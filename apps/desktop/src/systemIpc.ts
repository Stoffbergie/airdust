import * as Electron from "electron";

// @effect-diagnostics globalFetch:off
import { NOTIFYING_APP_IDS } from "@airdust/shared/notifyingApps";

import { type DaemonEndpoint, requestAuthenticatedDaemonShutdown } from "./daemonProcess.ts";
import { registerScreenShareIpc } from "./screenPicker.ts";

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

/** Lets the window use System Settings, share the screen, restart Airdust and look for updates. */
export function registerSystemIpc(getDaemon: () => DaemonEndpoint | null): void {
  registerScreenShareIpc();
  registerDefaultEmailAppIpc();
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
