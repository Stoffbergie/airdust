import * as Electron from "electron";

import type { DesktopLaunchAtLogin } from "@teamdust/contracts";

import { GET_LAUNCH_AT_LOGIN_CHANNEL, SET_LAUNCH_AT_LOGIN_CHANNEL } from "../ipc/channels.ts";

type IsTrustedSender = (event: Electron.IpcMainInvokeEvent) => boolean;

function canChangeLaunchAtLogin(): boolean {
  return Electron.app.isPackaged && process.platform === "darwin";
}

function readLaunchAtLogin(): DesktopLaunchAtLogin {
  if (!canChangeLaunchAtLogin()) {
    return { enabled: false, needsApproval: false, canChange: false };
  }
  const settings = Electron.app.getLoginItemSettings();
  return {
    enabled: settings.openAtLogin || settings.status === "enabled",
    needsApproval: settings.status === "requires-approval",
    canChange: true,
  };
}

/** True when macOS started the app as a login item, so it should start without a window. */
export function wasOpenedAtLogin(): boolean {
  if (!canChangeLaunchAtLogin()) return false;
  return Electron.app.getLoginItemSettings().wasOpenedAtLogin;
}

/** Lets the user choose to start Teamdust with the Mac. Nothing is registered unless they do. */
export function handleLaunchAtLogin(isTrustedSender: IsTrustedSender): () => void {
  Electron.ipcMain.handle(GET_LAUNCH_AT_LOGIN_CHANNEL, (event) => {
    if (!isTrustedSender(event)) return null;
    return readLaunchAtLogin();
  });
  Electron.ipcMain.handle(SET_LAUNCH_AT_LOGIN_CHANNEL, (event, enabled: unknown) => {
    if (!isTrustedSender(event) || typeof enabled !== "boolean") return null;
    if (canChangeLaunchAtLogin()) Electron.app.setLoginItemSettings({ openAtLogin: enabled });
    return readLaunchAtLogin();
  });
  return () => {
    Electron.ipcMain.removeHandler(GET_LAUNCH_AT_LOGIN_CHANNEL);
    Electron.ipcMain.removeHandler(SET_LAUNCH_AT_LOGIN_CHANNEL);
  };
}
