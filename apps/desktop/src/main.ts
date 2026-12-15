// @effect-diagnostics nodeBuiltinImport:off -- Electron main process entry point.
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeRuntime from "@effect/platform-node/NodeRuntime";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { DesktopServerConnection } from "@teamdust/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FetchHttpClient } from "effect/http";
import * as Electron from "electron";

import * as DesktopBackend from "./backend/DesktopBackend.ts";
import {
  APP_URL,
  handleAppProtocol,
  registerAppSchemePrivileges,
  serverOriginOf,
} from "./electron/appProtocol.ts";
import {
  GET_SERVER_CONNECTION_CHANNEL,
  NOTIFICATION_CLICK_CHANNEL,
  OPEN_EXTERNAL_CHANNEL,
  SHOW_NOTIFICATION_CHANNEL,
} from "./ipc/channels.ts";

Electron.app.setName("Teamdust");
if (process.platform === "darwin") {
  Electron.app.setPath(
    "userData",
    NodePath.join(NodeOS.homedir(), "Library", "Application Support", "Teamdust"),
  );
}

registerAppSchemePrivileges();

const isOnlyCopy = Electron.app.requestSingleInstanceLock();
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

  defaultSession.setPermissionCheckHandler((_webContents, permission, requestingOrigin) => {
    if (!isAllowedOrigin(requestingOrigin)) return false;
    return (
      permission === "media" || permission === "display-capture" || permission === "notifications"
    );
  });

  defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    const origin = webContents.getURL();
    if (!isAllowedOrigin(origin)) {
      callback(false);
      return;
    }
    const allowed =
      permission === "media" || permission === "display-capture" || permission === "notifications";
    callback(allowed);
  });

  defaultSession.setDisplayMediaRequestHandler(
    async (_request, callback) => {
      try {
        const sources = await Electron.desktopCapturer.getSources({
          types: ["screen", "window"],
          thumbnailSize: { width: 1, height: 1 },
        });
        const primary = sources[0];
        if (primary === undefined) {
          callback({});
          return;
        }
        callback({ video: primary });
      } catch {
        callback({});
      }
    },
    { useSystemPicker: process.platform === "darwin" },
  );
}

function createMainWindow(): Electron.BrowserWindow {
  const win = new Electron.BrowserWindow({
    width: 1320,
    height: 880,
    minWidth: 960,
    minHeight: 620,
    title: "Teamdust",
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
    webPreferences: {
      preload: NodePath.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.on("close", (event) => {
    if (isQuitting || process.platform !== "darwin") return;
    event.preventDefault();
    win.hide();
  });

  void win.loadURL(appUrl);
  return win;
}

Electron.ipcMain.on(GET_SERVER_CONNECTION_CHANNEL, (event) => {
  event.returnValue = serverConnection;
});

Electron.ipcMain.handle(OPEN_EXTERNAL_CHANNEL, async (_event, rawUrl: unknown) => {
  if (typeof rawUrl !== "string") return false;
  try {
    const parsed = new URL(rawUrl);
    if (
      parsed.protocol !== "https:" &&
      parsed.protocol !== "http:" &&
      parsed.protocol !== "mailto:"
    ) {
      return false;
    }
    await Electron.shell.openExternal(parsed.toString());
    return true;
  } catch {
    return false;
  }
});

const activeNotifications = new Set<Electron.Notification>();

Electron.ipcMain.on(
  SHOW_NOTIFICATION_CHANNEL,
  (_event, options: { title?: string; body?: string; conversationId?: string } | null) => {
    if (!Electron.Notification.isSupported()) return;
    if (options === null || typeof options !== "object") return;
    const title = typeof options.title === "string" ? options.title : "Teamdust";
    const body = typeof options.body === "string" ? options.body : "";
    const conversationId =
      typeof options.conversationId === "string" ? options.conversationId : undefined;
    const notification = new Electron.Notification({ title, body });
    activeNotifications.add(notification);
    notification.on("click", () => {
      activeNotifications.delete(notification);
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.show();
        mainWindow.focus();
        if (conversationId) {
          mainWindow.webContents.send(NOTIFICATION_CLICK_CHANNEL, conversationId);
        }
      }
    });
    notification.on("close", () => {
      activeNotifications.delete(notification);
    });
    notification.show();
  },
);

Electron.app.on("before-quit", () => {
  isQuitting = true;
});

Electron.app.on("second-instance", () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.show();
    mainWindow.focus();
  }
});

Electron.app.on("activate", () => {
  if (mainWindow === null || mainWindow.isDestroyed()) {
    mainWindow = createMainWindow();
  } else {
    mainWindow.show();
    mainWindow.focus();
  }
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
  mainWindow = createMainWindow();
  yield* Effect.callback<void>((resume) => {
    Electron.app.once("will-quit", () => resume(Effect.void));
  });
}).pipe(Effect.provide(backendLayer));

if (isOnlyCopy) {
  NodeRuntime.runMain(startDesktop);
}
