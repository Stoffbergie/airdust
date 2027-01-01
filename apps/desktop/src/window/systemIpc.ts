import * as Electron from "electron";

import { NOTIFYING_APP_IDS } from "@airdust/shared/notifications/notifyingApps";

import { registerScreenShareIpc } from "../calls/screenPicker.ts";
import {
  type DaemonEndpoint,
  requestAuthenticatedDaemonShutdown,
} from "../daemon/daemonProcess.ts";
import { registerUpdateIpc } from "../update/updateIpc.ts";

const NOTIFICATION_SETTINGS =
  "x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=";

/** The pages of System Settings that Airdust leads to. */
const SYSTEM_SETTINGS_URLS: Readonly<Record<string, string>> = {
  "full-disk-access": "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles",
  automation: "x-apple.systempreferences:com.apple.preference.security?Privacy_Automation",
  "files-and-folders":
    "x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders",
  "login-items": "x-apple.systempreferences:com.apple.LoginItems-Settings.extension",
  accessibility: "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
  calendars: "x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars",
  reminders: "x-apple.systempreferences:com.apple.preference.security?Privacy_Reminders",
  camera: "x-apple.systempreferences:com.apple.preference.security?Privacy_Camera",
  microphone: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone",
  screen: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
  notifications: `${NOTIFICATION_SETTINGS}dev.stoff.airdust.notifier`,
  ...Object.fromEntries(
    Object.entries(NOTIFYING_APP_IDS).map(([app, id]) => [
      `notifications-${app}`,
      `${NOTIFICATION_SETTINGS}${id}`,
    ]),
  ),
};

/** Lets the window see and choose who opens email links. Only the installed app can be chosen. */
function registerDefaultEmailAppIpc(): void {
  const canBeDefault = process.platform === "darwin" && Electron.app.isPackaged;
  Electron.ipcMain.handle("airdust:is-default-email-app", () =>
    canBeDefault ? Electron.app.isDefaultProtocolClient("mailto") : undefined,
  );
  Electron.ipcMain.handle(
    "airdust:make-default-email-app",
    () => canBeDefault && Electron.app.setAsDefaultProtocolClient("mailto"),
  );
}

/** Lets the window use System Settings, share the screen and restart Airdust. */
export function registerSystemIpc(getDaemon: () => DaemonEndpoint | null): void {
  registerScreenShareIpc();
  registerDefaultEmailAppIpc();
  registerUpdateIpc(getDaemon);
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
}
