// @effect-diagnostics nodeBuiltinImport:off
import * as NodePath from "node:path";

import * as Electron from "electron";

import { APP_URL, handleAppProtocol, registerAppSchemePrivileges } from "./appProtocol.ts";
import { ensureDaemonRunning } from "./daemonProcess.ts";
import { createMainWindow } from "./mainWindow.ts";

function resolveResource(...segments: ReadonlyArray<string>): string {
  if (Electron.app.isPackaged) {
    return NodePath.join(process.resourcesPath, ...segments);
  }
  return NodePath.join(__dirname, "../..", ...segments);
}

function buildResourcePaths(): {
  readonly webDir: string;
  readonly daemonBinaryPath: string;
  readonly calendarHelperPath: string;
} {
  if (Electron.app.isPackaged) {
    return {
      webDir: resolveResource("web"),
      daemonBinaryPath: resolveResource("daemon", "airdustd"),
      calendarHelperPath: resolveResource("calendar-helper", "airdust-calendar-helper"),
    };
  }
  return {
    webDir: resolveResource("web", "dist"),
    daemonBinaryPath: resolveResource("daemon", "dist", "airdustd"),
    calendarHelperPath: resolveResource(
      "calendar-helper",
      ".build",
      "release",
      "airdust-calendar-helper",
    ),
  };
}

registerAppSchemePrivileges();

const isOnlyInstance = Electron.app.requestSingleInstanceLock();
let mainWindow: Electron.BrowserWindow | null = null;

if (!isOnlyInstance) {
  Electron.app.quit();
} else {
  Electron.app.on("second-instance", () => {
    if (mainWindow === null || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });

  Electron.app.on("window-all-closed", () => {
    Electron.app.quit();
  });

  void Electron.app
    .whenReady()
    .then(async () => {
      const devUrl = process.env["VITE_DEV_SERVER_URL"]?.trim();
      const paths = buildResourcePaths();
      const daemon = await ensureDaemonRunning({
        daemonBinaryPath: paths.daemonBinaryPath,
        calendarHelperPath: paths.calendarHelperPath,
      });
      if (devUrl === undefined || devUrl.length === 0) {
        handleAppProtocol(paths.webDir, daemon);
      }
      const targetUrl = new URL(devUrl && devUrl.length > 0 ? devUrl : APP_URL);
      mainWindow = createMainWindow({
        appUrl: targetUrl,
        preloadPath: NodePath.join(__dirname, "preload.cjs"),
      });
      mainWindow.on("closed", () => {
        mainWindow = null;
      });
    })
    .catch((error: unknown) => {
      const detail = error instanceof Error ? error.message : String(error);
      Electron.dialog.showErrorBox("Airdust could not start", detail);
      Electron.app.quit();
    });
}
