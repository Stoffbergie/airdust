// @effect-diagnostics nodeBuiltinImport:off
import * as NodePath from "node:path";

import * as Electron from "electron";

import { registerCallIpcHandler } from "./calls/callWindow.ts";
import { registerConfirmationIpcHandlers } from "./daemon/confirmationIpc.ts";
import { DaemonConnection } from "./daemon/DaemonConnection.ts";
import type { DaemonEndpoint } from "./daemon/daemonProcess.ts";
import { clearAttachmentTempDir } from "./files/attachmentDownload.ts";
import { registerAttachmentIpcHandlers } from "./files/attachmentsIpc.ts";
import { registerPagePdfIpcHandler } from "./files/pagePdfIpc.ts";
import { registerPrintIpcHandlers } from "./files/printIpc.ts";
import { registerOpenedLinks } from "./links/openedLinks.ts";
import { forgetWhatsAppLink } from "./links/whatsappLink.ts";
import { APP_URL, handleAppProtocol, registerAppSchemePrivileges } from "./window/appProtocol.ts";
import { createMainWindow, readPlaceBehind } from "./window/mainWindow.ts";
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
} from "./window/shellPrefs.ts";
import { registerSystemIpc } from "./window/systemIpc.ts";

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
      voiceHelperPath: resolveResource("voice-helper", "airdust-voice-helper"),
      whatsappHelperPath: resolveResource("whatsapp-helper", "airdust-whatsapp-helper"),
      notifierPath: resolveResource("notifier/Airdust.app/Contents/MacOS/airdust-notifier"),
    };
  }
  return {
    webDir: resolveResource("web", "dist"),
    iconsDir: resolveResource("desktop", "resources"),
    daemonBinaryPath: resolveResource("daemon", "dist", "airdustd"),
    calendarHelperPath: resolveResource(
      "../helpers/calendar",
      ".build",
      "release",
      "airdust-calendar-helper",
    ),
    voiceHelperPath: resolveResource("../helpers/voice/.build/release/airdust-voice-helper"),
    whatsappHelperPath: resolveResource(
      "../helpers/whatsapp/.build/release/airdust-whatsapp-helper",
    ),
    notifierPath: resolveResource("../helpers/notifier/.build/release/airdust-notifier"),
  };
}

function registerDesktopIpcHandlers(args: {
  readonly iconsDir: string;
  readonly getDaemon: () => DaemonEndpoint | null;
  readonly getPrefs: () => DesktopShellPrefs;
  readonly updatePrefs: (patch: Partial<DesktopShellPrefs>) => void;
}): void {
  registerSystemIpc(args.getDaemon);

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
let placeBehind = readPlaceBehind(process.argv);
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
    isAskedFor: () => userActivated,
    placeBehind,
  });
  placeBehind = undefined;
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
      const forgetting = forgetWhatsAppLink();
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
      await forgetting;
      if (launchedInBackground && !userActivated && shellPrefs.unloadOnClose) Electron.app.quit();
    })
    .catch((error: unknown) => {
      const detail = error instanceof Error ? error.message : String(error);
      if (["fake", "local-fixtures"].includes(process.env["AIRDUST_MODE"] ?? "")) {
        process.stderr.write(`Airdust could not start: ${detail}\n`);
      } else {
        Electron.dialog.showErrorBox("Airdust could not start", detail);
      }
      Electron.app.quit();
    });
}
