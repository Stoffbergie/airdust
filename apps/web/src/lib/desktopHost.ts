export type DesktopSystemSettingsPane = "full-disk-access" | "calendars" | "reminders";
export type DesktopIconVariant = "cobalt" | "carbon" | "stone";

export interface DesktopUpdateCheckResult {
  readonly status: "up_to_date" | "update_available" | "error";
  readonly currentVersion: string;
  readonly latestVersion?: string | undefined;
  readonly releaseUrl?: string | undefined;
}

interface DesktopBridgeApi {
  readonly openSystemSettings: (pane: DesktopSystemSettingsPane) => Promise<boolean>;
  readonly relaunchApp: () => Promise<boolean>;
  readonly setAppIcon: (theme: DesktopIconVariant) => Promise<boolean>;
  readonly setLaunchAtLogin: (enabled: boolean) => Promise<boolean>;
  readonly setUnloadOnClose: (enabled: boolean) => Promise<boolean>;
  readonly checkForUpdates: () => Promise<DesktopUpdateCheckResult>;
}

declare global {
  interface Window {
    readonly __AIRDUST_DESKTOP__?: boolean | undefined;
    readonly __AIRDUST_DESKTOP_API__?: DesktopBridgeApi | undefined;
  }
}

function desktopBridge(): DesktopBridgeApi | undefined {
  return typeof window === "undefined" ? undefined : window.__AIRDUST_DESKTOP_API__;
}

/** Returns true when the UI is running inside the packaged macOS Electron shell. */
export function isDesktopHost(): boolean {
  return typeof window !== "undefined" && Boolean(window.__AIRDUST_DESKTOP__);
}

/** Opens the matching macOS Privacy & Security System Settings pane via the Electron host. */
export async function openDesktopSystemSettings(pane: DesktopSystemSettingsPane): Promise<boolean> {
  return (await desktopBridge()?.openSystemSettings(pane)) ?? false;
}

/** Opens an external `http:`, `https:`, or `mailto:` URL in the user's default browser. */
export function openExternalLink(url: string): void {
  if (typeof window !== "undefined") {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

/** Gracefully stops the local daemon and relaunches the desktop app to pick up new TCC grants. */
export async function relaunchDesktopApp(): Promise<boolean> {
  return (await desktopBridge()?.relaunchApp()) ?? false;
}

/** Updates the live macOS Dock icon variant and persists it for future launches. */
export async function setDesktopAppIcon(theme: DesktopIconVariant): Promise<boolean> {
  return (await desktopBridge()?.setAppIcon(theme)) ?? false;
}

/** Updates macOS Launch-at-Login registration via the Electron desktop shell. */
export async function setDesktopLaunchAtLogin(enabled: boolean): Promise<boolean> {
  return (await desktopBridge()?.setLaunchAtLogin(enabled)) ?? false;
}

/** Controls whether closing the last window unloads the renderer while staying in the Dock. */
export async function setDesktopUnloadOnClose(enabled: boolean): Promise<boolean> {
  return (await desktopBridge()?.setUnloadOnClose(enabled)) ?? false;
}

/** Queries GitHub Releases via the Electron main process to check whether a newer release exists. */
export async function checkDesktopForUpdates(
  fallbackVersion: string,
): Promise<DesktopUpdateCheckResult> {
  const api = desktopBridge();
  if (api === undefined) {
    return { status: "error", currentVersion: fallbackVersion };
  }
  return api.checkForUpdates();
}
