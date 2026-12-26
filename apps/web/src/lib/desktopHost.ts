// @effect-diagnostics globalFetch:off
import type { Appearance } from "./workspaceTypes.ts";

export type DesktopSystemSettingsPane =
  | "full-disk-access"
  | "calendars"
  | "reminders"
  | "camera"
  | "microphone";
export type DesktopIconVariant = "cobalt" | "carbon" | "stone";

export interface DesktopUpdateCheckResult {
  readonly status: "up_to_date" | "update_available" | "error";
  readonly currentVersion: string;
  readonly latestVersion?: string | undefined;
  readonly releaseUrl?: string | undefined;
}

export interface DesktopAttachmentResult {
  readonly ok: boolean;
  readonly filename?: string | undefined;
  readonly action?: "quickLook" | "opened" | "revealed" | undefined;
  readonly error?: string | undefined;
}

export interface DesktopShellPrefsView {
  readonly appIcon: DesktopIconVariant;
  readonly unloadOnClose: boolean;
  readonly launchAtLogin: boolean;
}

export interface DesktopConfirmationResult {
  readonly ok: boolean;
  readonly result?: unknown;
  readonly error?: string | undefined;
}

interface DesktopBridgeApi {
  readonly openSystemSettings: (pane: DesktopSystemSettingsPane) => Promise<boolean>;
  readonly relaunchApp: () => Promise<boolean>;
  readonly setAppIcon: (theme: DesktopIconVariant) => Promise<boolean>;
  readonly setAppearance?: ((appearance: Appearance) => Promise<boolean>) | undefined;
  readonly setLaunchAtLogin: (enabled: boolean) => Promise<boolean>;
  readonly setUnloadOnClose: (enabled: boolean) => Promise<boolean>;
  readonly getShellPrefs?: (() => Promise<DesktopShellPrefsView>) | undefined;
  readonly confirmPrivilegedAction?:
    | ((input: {
        readonly method: string;
        readonly params: Record<string, unknown>;
      }) => Promise<DesktopConfirmationResult>)
    | undefined;
  readonly checkForUpdates: () => Promise<DesktopUpdateCheckResult>;
  readonly openAttachment: (input: {
    readonly itemId: string;
    readonly partId: string;
    readonly mode: "quickLook" | "open";
  }) => Promise<DesktopAttachmentResult>;
  readonly saveAttachment: (input: {
    readonly itemId: string;
    readonly partId: string;
  }) => Promise<DesktopAttachmentResult>;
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

/** Makes the native window, menus and dialogs light or dark like the app. */
export async function setDesktopAppearance(appearance: Appearance): Promise<boolean> {
  return (await desktopBridge()?.setAppearance?.(appearance)) ?? false;
}

/** Updates macOS Launch-at-Login registration via the Electron desktop shell. */
export async function setDesktopLaunchAtLogin(enabled: boolean): Promise<boolean> {
  return (await desktopBridge()?.setLaunchAtLogin(enabled)) ?? false;
}

/** Controls whether closing the last window unloads the renderer while staying in the Dock. */
export async function setDesktopUnloadOnClose(enabled: boolean): Promise<boolean> {
  return (await desktopBridge()?.setUnloadOnClose(enabled)) ?? false;
}

/** Reads persisted native shell preferences (and live Login Item state) from the Electron host. */
export async function getDesktopShellPrefs(): Promise<DesktopShellPrefsView | null> {
  const fn = desktopBridge()?.getShellPrefs;
  if (fn === undefined) return null;
  try {
    return await fn();
  } catch {
    return null;
  }
}

/** Executes a privileged daemon RPC through the host-only confirmation IPC channel. */
export async function confirmDesktopPrivilegedAction(
  method: string,
  params: Record<string, unknown>,
): Promise<DesktopConfirmationResult> {
  const fn = desktopBridge()?.confirmPrivilegedAction;
  if (fn === undefined) {
    return { ok: false, error: "Desktop confirmation channel is unavailable" };
  }
  return fn({ method, params });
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

/** Lets the window save a file under a name. */
export function saveAsDownload(content: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(content);
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
}

async function triggerBrowserAttachmentDownload(
  itemId: string,
  partId: string,
): Promise<DesktopAttachmentResult> {
  try {
    const res = await fetch(
      `/api/attachments/${encodeURIComponent(itemId)}/${encodeURIComponent(partId)}`,
    );
    if (!res.ok) return { ok: false, error: "Attachment not downloaded yet" };
    const rawName = res.headers.get("x-airdust-filename") ?? "attachment";
    let filename = rawName;
    try {
      filename = decodeURIComponent(rawName);
    } catch {
      filename = rawName;
    }
    saveAsDownload(await res.blob(), filename);
    return { ok: true, filename };
  } catch {
    return { ok: false, error: "Could not download attachment" };
  }
}

/** Opens or Quick Looks a mail attachment through the Electron main process. */
export async function openDesktopAttachment(
  itemId: string,
  partId: string,
  mode: "quickLook" | "open",
): Promise<DesktopAttachmentResult> {
  const api = desktopBridge();
  if (api !== undefined) {
    return api.openAttachment({ itemId, partId, mode });
  }
  return triggerBrowserAttachmentDownload(itemId, partId);
}

/** Saves a mail attachment into the user's Downloads folder and reveals it in Finder. */
export async function saveDesktopAttachment(
  itemId: string,
  partId: string,
): Promise<DesktopAttachmentResult> {
  const api = desktopBridge();
  if (api !== undefined) {
    return api.saveAttachment({ itemId, partId });
  }
  return triggerBrowserAttachmentDownload(itemId, partId);
}
