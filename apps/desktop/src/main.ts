// @effect-diagnostics nodeBuiltinImport:off globalFetch:off
import * as NodePath from "node:path";

import * as Electron from "electron";

import { APP_URL, handleAppProtocol, registerAppSchemePrivileges } from "./appProtocol.ts";
import { clearAttachmentTempDir } from "./attachmentDownload.ts";
import { registerAttachmentIpcHandlers } from "./attachmentsIpc.ts";
import { registerCallIpcHandler } from "./callWindow.ts";
import { registerConfirmationIpcHandlers } from "./confirmationIpc.ts";
import { DaemonConnection } from "./DaemonConnection.ts";
import { type DaemonEndpoint, requestAuthenticatedDaemonShutdown } from "./daemonProcess.ts";
import { createMainWindow } from "./mainWindow.ts";
import { registerOpenedLinks } from "./openedLinks.ts";
import { registerPagePdfIpcHandler } from "./pagePdfIpc.ts";
import { registerPrintIpcHandlers } from "./printIpc.ts";
import { registerScreenShareIpc } from "./screenPicker.ts";
import {
  applyDesktopAppearance,
  applyDesktopDockIcon,
  applySavedDockIcon,
  DEFAULT_PREFS,
  type DesktopShellPrefs,
  followUnreadCount,
  onServiceStopped,
  isDesktopAppearance,
  loadDesktopShellPrefs,
  saveDesktopShellPrefs,
  showDockUnreadCount,
} from "./shellPrefs.ts";

const SYSTEM_SETTINGS_URLS: Readonly<Record<string, string>> = {
  "full-disk-access": "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles",
  accessibility: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
  calendars: "x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars",
  reminders: "x-apple.systempreferences:com.apple.preference.security?Privacy_Reminders",
  camera: "x-apple.systempreferences:com.apple.preference.security?Privacy_Camera",
  microphone: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
  screen: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
  notifications:
    "x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=dev.stoff.airdust.notifier",
};

function resolveResource(...segments: ReadonlyArray<string>): string {
  if (Electron.app.isPackaged) {
    return NodePath.join(process.resourcesPath, ...segments);
  }
  return NodePath.join(__dirname, "../..", ...segments);
}

function buildResourcePaths() {
  if (Electron.app.isPackaged) {
    return {
      webDir: resolveResource("web"),
      iconsDir: resolveResource("icons"),
      daemonBinaryPath: resolveResource("daemon", "airdustd"),
      calendarHelperPath: resolveResource("calendar-helper", "airdust-calendar-helper"),
      notifierPath: resolveResource("notifier/Airdust.app/Contents/MacOS/airdust-notifier"),
    };
  }
  return {
    webDir: resolveResource("web", "dist"),
    iconsDir: resolveResource("desktop", "resources"),
    daemonBinaryPath: resolveResource("daemon", "dist", "airdustd"),
    calendarHelperPath: resolveResource(
      "calendar-helper",
      ".build",
      "release",
      "airdust-calendar-helper",
    ),
    notifierPath: resolveResource("notifier/.build/release/airdust-notifier"),
  };
}

function compareSemver(a: string, b: string): number {
  const pa = a
    .replace(/^v/i, "")
    .split(".")
    .map((n) => Number.parseInt(n, 10) || 0);
  const pb = b
    .replace(/^v/i, "")
    .split(".")
    .map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

async function checkLatestRelease(currentVersion: string) {
  try {
    const res = await fetch("https://api.github.com/repos/Stoffbergie/airdust/releases/latest", {
      headers: {
        accept: "application/vnd.github+json",
        "user-agent": `Airdust/${currentVersion}`,
      },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return { status: "error" as const, currentVersion };
    const data = (await res.json()) as {
      readonly tag_name?: unknown;
      readonly html_url?: unknown;
    };
    const tag = typeof data.tag_name === "string" ? data.tag_name.replace(/^v/i, "") : "";
    if (tag.length === 0) return { status: "error" as const, currentVersion };
    const releaseUrl = typeof data.html_url === "string" ? data.html_url : undefined;
    if (compareSemver(tag, currentVersion) > 0) {
      return {
        status: "update_available" as const,
        currentVersion,
        latestVersion: tag,
        releaseUrl,
      };
    }
    return { status: "up_to_date" as const, currentVersion, latestVersion: tag, releaseUrl };
  } catch {
    return { status: "error" as const, currentVersion };
  }
}

function registerSystemIpc(getDaemon: () => DaemonEndpoint | null): void {
  Electron.ipcMain.handle("airdust:open-system-settings", async (_event, pane: unknown) => {
    if (typeof pane !== "string" || !Object.hasOwn(SYSTEM_SETTINGS_URLS, pane)) return false;
    const target = SYSTEM_SETTINGS_URLS[pane];
    if (target === undefined) return false;
    await Electron.shell.openExternal(target);
    return true;
  });

  Electron.ipcMain.handle("airdust:relaunch-app", async () => {
    const daemon = getDaemon();
    if (daemon !== null) {
      await requestAuthenticatedDaemonShutdown(daemon.port, daemon.uiToken);
    }
    Electron.app.relaunch();
    Electron.app.exit(0);
    return true;
  });

  Electron.ipcMain.handle("airdust:take-window-picture", async (event) =>
    (await event.sender.capturePage()).toJPEG(95),
  );
  Electron.ipcMain.handle("airdust:check-updates", () =>
    checkLatestRelease(Electron.app.getVersion()),
  );
}

function registerDesktopIpcHandlers(args: {
  readonly iconsDir: string;
  readonly getDaemon: () => DaemonEndpoint | null;
  readonly getPrefs: () => DesktopShellPrefs;
  readonly updatePrefs: (patch: Partial<DesktopShellPrefs>) => void;
}): void {
  registerSystemIpc(args.getDaemon);
  registerScreenShareIpc();

  Electron.ipcMain.handle("airdust:get-shell-prefs", () => {
    const current = args.getPrefs();
    if (process.platform === "darwin" && Electron.app.isPackaged) {
      const loginItem = Electron.app.getLoginItemSettings();
      return { ...current, launchAtLogin: loginItem.openAtLogin };
    }
    return current;
  });

  Electron.ipcMain.handle("airdust:set-app-icon", (_event, theme: unknown) => {
    if (theme !== "cobalt" && theme !== "carbon" && theme !== "stone") return false;
    args.updatePrefs({ appIcon: theme });
    return applyDesktopDockIcon(args.iconsDir, theme);
  });

  Electron.ipcMain.handle("airdust:set-unread-count", (_event, count: unknown) => {
    if (typeof count === "number") showDockUnreadCount(count);
  });

  Electron.ipcMain.handle("airdust:set-appearance", (_event, appearance: unknown) => {
    if (!isDesktopAppearance(appearance)) return false;
    args.updatePrefs({ appearance });
    applyDesktopAppearance(appearance);
    return true;
  });

  Electron.ipcMain.handle("airdust:set-launch-at-login", (_event, enabled: unknown) => {
    if (typeof enabled !== "boolean") return false;
    Electron.app.setLoginItemSettings({ openAtLogin: enabled });
    if (Electron.app.getLoginItemSettings().openAtLogin !== enabled) return false;
    args.updatePrefs({ launchAtLogin: enabled });
    return true;
  });

  Electron.ipcMain.handle("airdust:set-unload-on-close", (_event, enabled: unknown) => {
    if (typeof enabled !== "boolean") return false;
    args.updatePrefs({ unloadOnClose: enabled });
    return true;
  });
}

registerAppSchemePrivileges();

const isOnlyInstance = Electron.app.requestSingleInstanceLock();
let mainWindow: Electron.BrowserWindow | null = null;
let targetUrl: URL | null = null;
let userActivated = false;
let shellPrefs: DesktopShellPrefs = DEFAULT_PREFS;

function isBackgroundLaunch(): boolean {
  return (
    process.argv.includes("--background") ||
    (process.platform === "darwin" && Electron.app.getLoginItemSettings().wasOpenedAtLogin)
  );
}

function openOrFocusMainWindow(): void {
  if (mainWindow !== null && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    return;
  }
  if (targetUrl === null) return;
  mainWindow = createMainWindow({
    appUrl: targetUrl,
    preloadPath: NodePath.join(__dirname, "preload.cjs"),
  });
  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

if (!isOnlyInstance) {
  Electron.app.quit();
} else {
  const paths = buildResourcePaths();
  const connection = new DaemonConnection(paths);
  registerDesktopIpcHandlers({
    iconsDir: paths.iconsDir,
    getDaemon: () => connection.current(),
    getPrefs: () => shellPrefs,
    updatePrefs: (patch) => {
      shellPrefs = { ...shellPrefs, ...patch };
      saveDesktopShellPrefs(shellPrefs);
    },
  });
  registerAttachmentIpcHandlers({
    getDaemon: () => connection.current(),
    getWindow: () => mainWindow,
  });
  registerPrintIpcHandlers({
    getDaemon: () => connection.current(),
    getWindow: () => mainWindow,
  });
  registerConfirmationIpcHandlers(() => connection.current());
  registerPagePdfIpcHandler();
  registerCallIpcHandler();
  registerOpenedLinks({
    showWindow: () => {
      userActivated = true;
      openOrFocusMainWindow();
    },
    getWindow: () => mainWindow,
  });

  Electron.app.on("second-instance", () => {
    userActivated = true;
    openOrFocusMainWindow();
  });
  Electron.app.on("activate", () => {
    userActivated = true;
    openOrFocusMainWindow();
  });
  Electron.app.on("window-all-closed", () => {
    if (process.platform === "darwin" && !shellPrefs.unloadOnClose) return;
    void connection.reach().then(() => {
      if (Electron.BrowserWindow.getAllWindows().length === 0) Electron.app.quit();
    });
  });

  const opening = connection.open();
  opening.catch(() => undefined);

  void Electron.app
    .whenReady()
    .then(async () => {
      clearAttachmentTempDir();
      shellPrefs = loadDesktopShellPrefs();
      applyDesktopAppearance(shellPrefs.appearance);
      applySavedDockIcon(paths.iconsDir, shellPrefs.appIcon);
      followUnreadCount();
      const devUrl = process.env["VITE_DEV_SERVER_URL"]?.trim();
      if (devUrl === undefined || devUrl.length === 0) {
        handleAppProtocol(paths.webDir, connection);
      } else {
        await opening;
      }
      targetUrl = new URL(devUrl && devUrl.length > 0 ? devUrl : APP_URL);
      const launchedInBackground = isBackgroundLaunch();
      if (!launchedInBackground || userActivated) openOrFocusMainWindow();
      await opening;
      onServiceStopped(() => void connection.recover());
      if (launchedInBackground && !userActivated && shellPrefs.unloadOnClose) Electron.app.quit();
    })
    .catch((error: unknown) => {
      const detail = error instanceof Error ? error.message : String(error);
      Electron.dialog.showErrorBox("Airdust could not start", detail);
      Electron.app.quit();
    });
}
