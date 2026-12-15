// @effect-diagnostics nodeBuiltinImport:off globalFetch:off globalDate:off -- macOS permissions, System Settings links, and one-time onboarding persistence for the desktop shell.
import * as NodeChildProcess from "node:child_process";

import * as Electron from "electron";

import type {
  DesktopKeychainUnlockResult,
  DesktopMediaAccess,
  DesktopServerConnection,
  DesktopSettingsPane,
  DesktopSetupStatus,
  DesktopTeamsDataAccess,
} from "@teamdust/contracts";
import { TOKEN_QUERY_PARAM } from "@teamdust/shared/connectionUrl";

import {
  ALLOW_NOTIFICATIONS_CHANNEL,
  COMPLETE_SETUP_CHANNEL,
  GET_SETUP_STATUS_CHANNEL,
  OPEN_SYSTEM_SETTINGS_CHANNEL,
  OPEN_TEAMS_APP_CHANNEL,
  RELAUNCH_APP_CHANNEL,
  REQUEST_MEDIA_ACCESS_CHANNEL,
  UNLOCK_TEAMS_KEYCHAIN_CHANNEL,
} from "../ipc/channels.ts";
import { readJsonFile, userDataFile, writeJsonFile } from "./jsonFile.ts";
import { readMacNotificationAllowances, readOwnBundleId } from "./macNotificationSettings.ts";

type IsTrustedSender = (event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) => boolean;

const SETUP_FILE_NAME = "setup.json";

interface ServerTeamsProbe {
  readonly teamsData: DesktopTeamsDataAccess;
  readonly keychainCached: boolean;
}

function isSettingsPane(value: unknown): value is DesktopSettingsPane {
  return (
    value === "fullDiskAccess" ||
    value === "teamdustNotifications" ||
    value === "teamsNotifications" ||
    value === "microphone" ||
    value === "camera"
  );
}

function isMediaKind(value: unknown): value is "microphone" | "camera" {
  return value === "microphone" || value === "camera";
}

function isTeamsDataAccess(value: unknown): value is DesktopTeamsDataAccess {
  return (
    value === "readable" ||
    value === "fullDiskAccessRequired" ||
    value === "teamsNotFound" ||
    value === "unreadable"
  );
}

function settingsUrlFor(pane: DesktopSettingsPane): string {
  switch (pane) {
    case "fullDiskAccess":
      return "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles";
    case "teamdustNotifications":
      return `x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=${readOwnBundleId()}`;
    case "teamsNotifications":
      return "x-apple.systempreferences:com.apple.Notifications-Settings.extension?id=com.microsoft.teams2";
    case "microphone":
      return "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone";
    case "camera":
      return "x-apple.systempreferences:com.apple.preference.security?Privacy_Camera";
  }
}

function readSetupCompleted(): boolean {
  const stored = readJsonFile(userDataFile(SETUP_FILE_NAME));
  return (
    typeof stored === "object" &&
    stored !== null &&
    "completed" in stored &&
    stored.completed === true
  );
}

function writeSetupCompleted(): void {
  writeJsonFile(userDataFile(SETUP_FILE_NAME), {
    completed: true,
    completedAt: new Date().toISOString(),
  });
}

function readMediaAccess(kind: "microphone" | "camera"): DesktopMediaAccess {
  if (process.platform !== "darwin") return "granted";
  const status = Electron.systemPreferences.getMediaAccessStatus(kind);
  if (
    status === "granted" ||
    status === "not-determined" ||
    status === "denied" ||
    status === "restricted"
  ) {
    return status;
  }
  return "unknown";
}

function serverEndpointUrl(
  connection: DesktopServerConnection | null,
  pathname: string,
): string | null {
  if (connection === null) return null;
  const parsed = new URL(connection.socketUrl);
  const protocol = parsed.protocol === "wss:" ? "https:" : "http:";
  const token = parsed.searchParams.get(TOKEN_QUERY_PARAM);
  if (token === null) return null;
  const endpoint = new URL(`${protocol}//${parsed.host}${pathname}`);
  endpoint.searchParams.set(TOKEN_QUERY_PARAM, token);
  return endpoint.toString();
}

async function queryServerTeamsProbe(
  connection: DesktopServerConnection | null,
): Promise<ServerTeamsProbe> {
  if (process.platform !== "darwin") {
    return { teamsData: "readable", keychainCached: true };
  }
  const url = serverEndpointUrl(connection, "/setup/teams");
  if (url === null) {
    return { teamsData: "unreadable", keychainCached: false };
  }
  try {
    const response = await fetch(url);
    if (!response.ok) return { teamsData: "unreadable", keychainCached: false };
    const body = (await response.json()) as { teamsData?: unknown; keychainCached?: unknown };
    return {
      teamsData: isTeamsDataAccess(body.teamsData) ? body.teamsData : "unreadable",
      keychainCached: body.keychainCached === true,
    };
  } catch {
    return { teamsData: "unreadable", keychainCached: false };
  }
}

async function requestServerKeychainUnlock(
  connection: DesktopServerConnection | null,
): Promise<DesktopKeychainUnlockResult> {
  const url = serverEndpointUrl(connection, "/setup/unlock-keychain");
  if (url === null) {
    return { ok: false, error: "The local Teamdust server isn’t ready yet." };
  }
  try {
    const response = await fetch(url, { method: "POST" });
    if (!response.ok) {
      return { ok: false, error: "Could not reach the local Teamdust server." };
    }
    const body = (await response.json()) as { ok?: unknown; error?: unknown };
    return {
      ok: body.ok === true,
      error: typeof body.error === "string" ? body.error : null,
    };
  } catch {
    return { ok: false, error: "Could not reach the local Teamdust server." };
  }
}

async function buildSetupStatus(
  getServerConnection: () => DesktopServerConnection | null,
): Promise<DesktopSetupStatus> {
  const [teamsProbe, notifications] = await Promise.all([
    queryServerTeamsProbe(getServerConnection()),
    readMacNotificationAllowances(),
  ]);
  return {
    platform: process.platform === "darwin" ? "darwin" : "other",
    completed: readSetupCompleted(),
    teamsData: teamsProbe.teamsData,
    keychainCached: teamsProbe.keychainCached,
    notifications,
    microphone: readMediaAccess("microphone"),
    camera: readMediaAccess("camera"),
  };
}

function launchTeamsApp(): Promise<boolean> {
  if (process.platform !== "darwin") return Promise.resolve(false);
  return new Promise((resolve) => {
    NodeChildProcess.execFile("open", ["-a", "Microsoft Teams"], (error) => {
      resolve(error === null);
    });
  });
}

function registerSetupInvokeHandlers(
  isTrustedSender: IsTrustedSender,
  getServerConnection: () => DesktopServerConnection | null,
): void {
  Electron.ipcMain.handle(GET_SETUP_STATUS_CHANNEL, (event) => {
    if (!isTrustedSender(event)) return null;
    return buildSetupStatus(getServerConnection);
  });

  Electron.ipcMain.handle(OPEN_SYSTEM_SETTINGS_CHANNEL, async (event, pane: unknown) => {
    if (!isTrustedSender(event) || !isSettingsPane(pane)) return false;
    await Electron.shell.openExternal(settingsUrlFor(pane));
    return true;
  });

  Electron.ipcMain.handle(OPEN_TEAMS_APP_CHANNEL, (event) => {
    if (!isTrustedSender(event)) return false;
    return launchTeamsApp();
  });

  Electron.ipcMain.handle(UNLOCK_TEAMS_KEYCHAIN_CHANNEL, (event) => {
    if (!isTrustedSender(event)) return { ok: false, error: "Untrusted sender." };
    return requestServerKeychainUnlock(getServerConnection());
  });

  Electron.ipcMain.handle(ALLOW_NOTIFICATIONS_CHANNEL, async (event) => {
    if (!isTrustedSender(event)) return null;
    const before = await readMacNotificationAllowances();
    if (before.app === "denied") {
      await Electron.shell.openExternal(settingsUrlFor("teamdustNotifications"));
    } else if (Electron.Notification.isSupported()) {
      const promptNotification = new Electron.Notification({
        title: "Teamdust",
        body: "Notifications are enabled.",
        silent: true,
      });
      promptNotification.show();
    }
    return buildSetupStatus(getServerConnection);
  });

  Electron.ipcMain.handle(REQUEST_MEDIA_ACCESS_CHANNEL, async (event, kind: unknown) => {
    if (!isTrustedSender(event) || !isMediaKind(kind)) return null;
    if (process.platform === "darwin") {
      const current = readMediaAccess(kind);
      if (current === "denied" || current === "restricted") {
        await Electron.shell.openExternal(settingsUrlFor(kind));
      } else {
        await Electron.systemPreferences.askForMediaAccess(kind);
      }
    }
    return buildSetupStatus(getServerConnection);
  });

  Electron.ipcMain.handle(COMPLETE_SETUP_CHANNEL, (event) => {
    if (!isTrustedSender(event)) return null;
    writeSetupCompleted();
    return buildSetupStatus(getServerConnection);
  });
}

/** Registers desktop IPC handlers for macOS setup probes, System Settings links, and relaunch. */
export function handleSetupSupport(
  isTrustedSender: IsTrustedSender,
  getServerConnection: () => DesktopServerConnection | null,
): () => void {
  registerSetupInvokeHandlers(isTrustedSender, getServerConnection);
  const onRelaunch = (event: Electron.IpcMainEvent) => {
    if (!isTrustedSender(event)) return;
    Electron.app.relaunch();
    Electron.app.quit();
  };
  Electron.ipcMain.on(RELAUNCH_APP_CHANNEL, onRelaunch);

  return () => {
    Electron.ipcMain.removeHandler(GET_SETUP_STATUS_CHANNEL);
    Electron.ipcMain.removeHandler(OPEN_SYSTEM_SETTINGS_CHANNEL);
    Electron.ipcMain.removeHandler(OPEN_TEAMS_APP_CHANNEL);
    Electron.ipcMain.removeHandler(UNLOCK_TEAMS_KEYCHAIN_CHANNEL);
    Electron.ipcMain.removeHandler(ALLOW_NOTIFICATIONS_CHANNEL);
    Electron.ipcMain.removeHandler(REQUEST_MEDIA_ACCESS_CHANNEL);
    Electron.ipcMain.removeHandler(COMPLETE_SETUP_CHANNEL);
    Electron.ipcMain.removeListener(RELAUNCH_APP_CHANNEL, onRelaunch);
  };
}
