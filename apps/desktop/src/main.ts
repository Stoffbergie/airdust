// @effect-diagnostics nodeBuiltinImport:off -- Electron main process entry point.
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import { FetchHttpClient } from "effect/http";
import * as Layer from "effect/Layer";
import * as Electron from "electron";

import type { DesktopCallTrayState, DesktopServerConnection } from "@teamdust/contracts";

import * as DesktopBackend from "./backend/DesktopBackend.ts";
import {
  APP_URL,
  handleAppProtocol,
  registerAppSchemePrivileges,
  serverOriginOf,
} from "./electron/appProtocol.ts";
import { createCallTrayController } from "./electron/callTray.ts";
import { handleCommandLineTool } from "./electron/commandLineTool.ts";
import { openExternalUrl } from "./electron/externalUrl.ts";
import { handleLaunchAtLogin, wasOpenedAtLogin } from "./electron/launchAtLogin.ts";
import { attachPasteAndMatchStyle } from "./electron/pasteAndMatchStyle.ts";
import { attachTextContextMenu } from "./electron/textContextMenu.ts";
import { restoreWindowState, trackWindowState } from "./electron/windowState.ts";
import {
  CALL_TRAY_ACTION_CHANNEL,
  GET_SERVER_CONNECTION_CHANNEL,
  NOTIFICATION_CLICK_CHANNEL,
  NOTIFICATION_MARK_READ_CHANNEL,
  NOTIFICATION_REPLY_CHANNEL,
  OPEN_EXTERNAL_CHANNEL,
  SET_BADGE_COUNT_CHANNEL,
  SHOW_NOTIFICATION_CHANNEL,
  SYNC_CALL_TRAY_CHANNEL,
  SYSTEM_RESUME_CHANNEL,
} from "./ipc/channels.ts";
import { handleAppUpdates } from "./updates/appUpdates.ts";

const DEFAULT_WINDOW_WIDTH = 1320;
const DEFAULT_WINDOW_HEIGHT = 880;
const MIN_WINDOW_WIDTH = 960;
const MIN_WINDOW_HEIGHT = 620;
const DARWIN_MEDIA_FEATURES = ["ChromeWideEchoCancellation"] as const;

function appendEnabledFeatures(features: ReadonlyArray<string>): void {
  const existingRaw = Electron.app.commandLine.getSwitchValue("enable-features");
  const merged = new Set(
    existingRaw
      .split(",")
      .map((feature) => feature.trim())
      .filter((feature) => feature.length > 0),
  );
  for (const feature of features) {
    merged.add(feature);
  }
  Electron.app.commandLine.appendSwitch("enable-features", Array.from(merged).join(","));
}

function configureMediaCommandLineSwitches(): void {
  Electron.app.commandLine.appendSwitch("enable-webrtc-dscp");
  if (process.platform === "darwin") {
    appendEnabledFeatures(DARWIN_MEDIA_FEATURES);
  }
}

Electron.app.setName("Teamdust");
if (process.platform === "darwin") {
  Electron.app.setPath(
    "userData",
    NodePath.join(NodeOS.homedir(), "Library", "Application Support", "Teamdust"),
  );
}

configureMediaCommandLineSwitches();
registerAppSchemePrivileges();

const isOnlyCopy = Electron.app.requestSingleInstanceLock();
const BACKGROUND_ARGUMENT = "--background";
const startedInBackground = process.argv.includes(BACKGROUND_ARGUMENT);

if (!isOnlyCopy) {
  Electron.app.quit();
}

const devServerUrl = process.env.VITE_DEV_SERVER_URL?.trim() || undefined;
const appUrl = devServerUrl ?? APP_URL;

function resourcePath(...segments: ReadonlyArray<string>): string {
  if (Electron.app.isPackaged) return NodePath.join(process.resourcesPath, ...segments);
  return NodePath.join(__dirname, "../..", ...segments);
}

const serverEntryPath = Electron.app.isPackaged
  ? resourcePath("server", "bin.mjs")
  : resourcePath("server", "dist", "bin.mjs");
const webDirectory = Electron.app.isPackaged ? resourcePath("web") : resourcePath("web", "dist");

let mainWindow: Electron.BrowserWindow | null = null;
let isQuitting = false;
let serverConnection: DesktopServerConnection | null = null;
let desktopReady = false;
let pendingWindowOpen = false;

function configureMediaPermissions(allowedOrigin: string): void {
  const defaultSession = Electron.session.defaultSession;
  const isAllowedOrigin = (rawUrl: string): boolean => {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol === "teamdust:") return true;
      return parsed.origin === allowedOrigin;
    } catch {
      return false;
    }
  };

  const allowedPermissions = new Set([
    "media",
    "display-capture",
    "notifications",
    "clipboard-sanitized-write",
    "clipboard-read",
  ]);

  defaultSession.setPermissionCheckHandler((_webContents, permission, requestingOrigin) => {
    if (!isAllowedOrigin(requestingOrigin)) return false;
    return allowedPermissions.has(permission);
  });

  defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    const origin = webContents.getURL();
    if (!isAllowedOrigin(origin)) {
      callback(false);
      return;
    }
    callback(allowedPermissions.has(permission));
  });

  defaultSession.setDisplayMediaRequestHandler(
    (_request, callback) => {
      callback({});
    },
    { useSystemPicker: process.platform === "darwin" },
  );
}

function isFromAppMainFrame(event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean {
  if (mainWindow === null || mainWindow.isDestroyed()) return false;
  return event.senderFrame !== null && event.senderFrame === mainWindow.webContents.mainFrame;
}

function createMainWindow(show = true): Electron.BrowserWindow {
  const restored = restoreWindowState({ width: MIN_WINDOW_WIDTH, height: MIN_WINDOW_HEIGHT });
  const win = new Electron.BrowserWindow({
    ...(restored.bounds ?? { width: DEFAULT_WINDOW_WIDTH, height: DEFAULT_WINDOW_HEIGHT }),
    minWidth: MIN_WINDOW_WIDTH,
    minHeight: MIN_WINDOW_HEIGHT,
    show,
    title: "Teamdust",
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
    webPreferences: {
      preload: NodePath.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (restored.isMaximized) {
    if (show) {
      win.maximize();
    } else {
      win.once("show", () => {
        if (!win.isDestroyed()) win.maximize();
      });
    }
  }
  trackWindowState(win, { initiallyShown: show });
  attachTextContextMenu(win, (url) => {
    void openExternalUrl(url);
  });
  attachPasteAndMatchStyle(win);

  win.on("close", (event) => {
    if (isQuitting || process.platform !== "darwin") return;
    event.preventDefault();
    win.hide();
  });

  win.on("closed", () => {
    callTrayController.update({ activeCall: null, nextMeeting: null });
  });

  win.webContents.on("render-process-gone", () => {
    callTrayController.update({ activeCall: null, nextMeeting: null });
  });

  void win.loadURL(appUrl);
  return win;
}

function presentMainWindow(): void {
  if (!desktopReady) {
    pendingWindowOpen = true;
    return;
  }
  if (mainWindow === null || mainWindow.isDestroyed()) {
    mainWindow = createMainWindow(true);
  } else {
    mainWindow.show();
    mainWindow.focus();
  }
}

Electron.ipcMain.on(GET_SERVER_CONNECTION_CHANNEL, (event) => {
  event.returnValue = serverConnection;
});

Electron.ipcMain.handle(OPEN_EXTERNAL_CHANNEL, async (_event, rawUrl: unknown) => {
  if (typeof rawUrl !== "string") return false;
  return openExternalUrl(rawUrl);
});

const activeNotifications = new Set<Electron.Notification>();

Electron.ipcMain.on(
  SHOW_NOTIFICATION_CHANNEL,
  (
    _event,
    options: {
      title?: string;
      body?: string;
      conversationId?: string;
      tenantId?: string;
      messageId?: string;
      rootMessageId?: string;
      allowReply?: boolean;
    } | null,
  ) => {
    if (!Electron.Notification.isSupported()) return;
    if (options === null || typeof options !== "object") return;
    const title = typeof options.title === "string" ? options.title : "Teamdust";
    const body = typeof options.body === "string" ? options.body : "";
    const conversationId =
      typeof options.conversationId === "string" ? options.conversationId : undefined;
    const tenantId = typeof options.tenantId === "string" ? options.tenantId : undefined;
    const messageId = typeof options.messageId === "string" ? options.messageId : undefined;
    const rootMessageId =
      typeof options.rootMessageId === "string" ? options.rootMessageId : undefined;
    const allowReply = options.allowReply === true;
    const targetPayload =
      conversationId !== undefined
        ? {
            conversationId,
            ...(tenantId ? { tenantId } : {}),
            ...(messageId ? { messageId } : {}),
            ...(rootMessageId ? { rootMessageId } : {}),
          }
        : null;
    const notificationOptions: Electron.NotificationConstructorOptions = {
      title,
      body,
      ...(process.platform === "darwin" && allowReply && targetPayload !== null
        ? {
            hasReply: true,
            replyPlaceholder: "Reply…",
            actions: [{ type: "button", text: "Mark Read" }],
          }
        : {}),
    };
    const notification = new Electron.Notification(notificationOptions);
    activeNotifications.add(notification);
    notification.on("click", () => {
      activeNotifications.delete(notification);
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.show();
        mainWindow.focus();
        if (targetPayload !== null) {
          mainWindow.webContents.send(NOTIFICATION_CLICK_CHANNEL, targetPayload);
        }
      }
    });
    notification.on("reply", (_replyEvent, rawReply) => {
      activeNotifications.delete(notification);
      const reply = typeof rawReply === "string" ? rawReply.trim() : "";
      if (targetPayload !== null && reply.length > 0 && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(NOTIFICATION_REPLY_CHANNEL, {
          ...targetPayload,
          reply,
        });
      }
    });
    notification.on("action", (_actionEvent, index) => {
      activeNotifications.delete(notification);
      if (index === 0 && targetPayload !== null && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(NOTIFICATION_MARK_READ_CHANNEL, targetPayload);
      }
    });
    notification.on("close", () => {
      activeNotifications.delete(notification);
    });
    notification.show();
  },
);

function parseCallTrayState(raw: unknown): DesktopCallTrayState | null {
  if (raw === null || typeof raw !== "object") return null;
  const candidate = raw as Record<string, unknown>;

  let activeCall: DesktopCallTrayState["activeCall"] = null;
  if (candidate.activeCall !== null) {
    if (typeof candidate.activeCall !== "object") return null;
    const rawCall = candidate.activeCall as Record<string, unknown>;
    if (
      typeof rawCall.title !== "string" ||
      typeof rawCall.muted !== "boolean" ||
      typeof rawCall.phase !== "string"
    ) {
      return null;
    }
    activeCall = {
      title: rawCall.title,
      muted: rawCall.muted,
      phase: rawCall.phase,
    };
  }

  let nextMeeting: DesktopCallTrayState["nextMeeting"] = null;
  if (candidate.nextMeeting !== null) {
    if (typeof candidate.nextMeeting !== "object") return null;
    const rawMeeting = candidate.nextMeeting as Record<string, unknown>;
    if (
      typeof rawMeeting.title !== "string" ||
      typeof rawMeeting.joinUrl !== "string" ||
      typeof rawMeeting.startsInMinutes !== "number" ||
      !Number.isFinite(rawMeeting.startsInMinutes)
    ) {
      return null;
    }
    nextMeeting = {
      title: rawMeeting.title,
      joinUrl: rawMeeting.joinUrl,
      startsInMinutes: rawMeeting.startsInMinutes,
    };
  }

  return { activeCall, nextMeeting };
}

const callTrayController = createCallTrayController({
  onAction: (action) => {
    const needsFocus = action.kind === "expandCall" || action.kind === "joinMeeting";
    const dispatch = (win: Electron.BrowserWindow) => {
      if (win.isDestroyed()) return;
      if (win.webContents.isLoadingMainFrame()) {
        win.webContents.once("did-finish-load", () => {
          if (!win.isDestroyed()) {
            win.webContents.send(CALL_TRAY_ACTION_CHANNEL, action);
          }
        });
        return;
      }
      win.webContents.send(CALL_TRAY_ACTION_CHANNEL, action);
    };

    if (needsFocus) {
      if (mainWindow !== null && !mainWindow.isDestroyed()) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
      } else {
        presentMainWindow();
      }
    }
    if (mainWindow !== null && !mainWindow.isDestroyed()) {
      dispatch(mainWindow);
    }
  },
});

Electron.ipcMain.on(SET_BADGE_COUNT_CHANNEL, (event, rawCount: unknown) => {
  if (!isFromAppMainFrame(event)) return;
  const count =
    typeof rawCount === "number" && Number.isFinite(rawCount) ? Math.floor(rawCount) : 0;
  Electron.app.setBadgeCount(Math.max(0, count));
});

Electron.ipcMain.on(SYNC_CALL_TRAY_CHANNEL, (event, rawState: unknown) => {
  if (!isFromAppMainFrame(event)) return;
  const parsed = parseCallTrayState(rawState);
  if (parsed === null) return;
  callTrayController.update(parsed);
});

Electron.app.on("before-quit", () => {
  isQuitting = true;
});

Electron.app.on("will-quit", () => {
  callTrayController.dispose();
});

Electron.app.on("second-instance", (_event, argv) => {
  if (!argv.includes(BACKGROUND_ARGUMENT)) {
    presentMainWindow();
  }
});

Electron.app.on("activate", () => {
  presentMainWindow();
});

const backendLayer = DesktopBackend.layer({
  executablePath: process.execPath,
  serverEntryPath,
}).pipe(Layer.provide(Layer.mergeAll(NodeServices.layer, FetchHttpClient.layer)));

const startDesktop = Effect.gen(function* () {
  yield* Effect.promise(() => Electron.app.whenReady());
  const backend = yield* DesktopBackend.DesktopBackend;
  serverConnection = backend.connection;
  if (devServerUrl === undefined) {
    handleAppProtocol(webDirectory, serverOriginOf(backend.connection.socketUrl));
  }
  const allowedOrigin = devServerUrl ? new URL(devServerUrl).origin : new URL(APP_URL).origin;
  configureMediaPermissions(allowedOrigin);
  yield* Effect.acquireRelease(
    Effect.sync(() => handleLaunchAtLogin(isFromAppMainFrame)),
    (dispose) => Effect.sync(dispose),
  );
  yield* Effect.acquireRelease(
    Effect.sync(() => handleCommandLineTool(isFromAppMainFrame)),
    (dispose) => Effect.sync(dispose),
  );
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      handleAppUpdates({
        isTrustedSender: isFromAppMainFrame,
        getMainWindow: () => mainWindow,
      }),
    ),
    (dispose) => Effect.sync(dispose),
  );
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      const onResume = () => {
        if (mainWindow !== null && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(SYSTEM_RESUME_CHANNEL);
        }
      };
      Electron.powerMonitor.on("resume", onResume);
      return () => {
        Electron.powerMonitor.removeListener("resume", onResume);
      };
    }),
    (dispose) => Effect.sync(dispose),
  );
  desktopReady = true;
  const openedAtLogin = wasOpenedAtLogin();
  if (!startedInBackground && !openedAtLogin) {
    pendingWindowOpen = true;
  }
  if (pendingWindowOpen) {
    pendingWindowOpen = false;
    presentMainWindow();
  } else if (openedAtLogin && !startedInBackground) {
    mainWindow = createMainWindow(false);
  }
  yield* Effect.callback<void>((resume) => {
    Electron.app.once("will-quit", () => resume(Effect.void));
  });
}).pipe(Effect.scoped, Effect.provide(backendLayer));

if (isOnlyCopy) {
  NodeRuntime.runMain(startDesktop);
}
