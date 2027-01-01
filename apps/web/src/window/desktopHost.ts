import type { NotifyingApp } from "@airdust/contracts";
import { KnownFailure, readFailure } from "@airdust/shared/app/knownFailure";

import type { Appearance } from "../workspace/workspaceTypes.ts";

export type DesktopSystemSettingsPane =
  | "full-disk-access"
  | "accessibility"
  | "automation"
  | "files-and-folders"
  | "login-items"
  | "calendars"
  | "reminders"
  | "camera"
  | "microphone"
  | "screen"
  | "notifications"
  | `notifications-${NotifyingApp}`;
/** What can be shared in a call: a window the person picks, or the whole screen. */
export type SharedThing = "window" | "screen";
export type DesktopIconVariant = "cobalt" | "carbon" | "stone";

export interface DesktopUpdateCheckResult {
  readonly status: "up_to_date" | "update_available" | "error";
  readonly currentVersion: string;
  readonly latestVersion?: string | undefined;
  /** This copy cannot put the new version in its own place. */
  readonly isByHand?: boolean | undefined;
}

/** A newer version. Once it is ready, a restart is all it takes. */
export interface DesktopUpdate {
  readonly version: string;
  readonly isReady: boolean;
}

export type DesktopRestartAnswer = "restarting" | "unsent" | "failed";

export interface DesktopAttachmentResult {
  readonly ok: boolean;
  readonly filename?: string | undefined;
  readonly action?: "quickLook" | "opened" | "revealed" | undefined;
  readonly error?: string | undefined;
  readonly isCancelled?: boolean | undefined;
  /** Its provider did not hand it out, as opposed to anything that went wrong on this Mac. */
  readonly isRefused?: boolean | undefined;
  /** Whether it was foreseen, so that the error says what to do. */
  readonly isKnown?: boolean | undefined;
  /** The page of System Settings where it can be allowed. */
  readonly settings?: DesktopSystemSettingsPane | undefined;
}

/** Names the file of a mail or chat message. */
export interface FileRef {
  readonly itemId: string;
  readonly partId: string;
}

/** How much of a file is here. The total is missing when its source does not say. */
export interface FileProgress {
  readonly receivedBytes: number;
  readonly totalBytes?: number | undefined;
}

/** A link that was right-clicked, and where in the window. */
export interface PointedLink {
  readonly href: string;
  readonly x: number;
  readonly y: number;
}

interface DesktopFilesApi {
  readonly openAttachment: (
    input: FileRef & { readonly mode: "quickLook" | "open" },
  ) => Promise<DesktopAttachmentResult>;
  readonly saveAttachment: (input: FileRef) => Promise<DesktopAttachmentResult>;
  readonly cancelAttachment: (input: FileRef) => Promise<void>;
  readonly onAttachmentProgress: (listener: (progress: FileRef & FileProgress) => void) => void;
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
  readonly isKnown?: boolean | undefined;
}

export interface DesktopPrinter {
  readonly id: string;
  readonly name: string;
}

export interface DesktopPrintJob {
  readonly html: string;
  /** What the job is called in the list of the printer. */
  readonly name: string;
  readonly printerId: string;
  readonly copies: number;
  readonly isTwoSided: boolean;
  readonly isColour: boolean;
  /** Files printed after the page, as they are. */
  readonly attachments: ReadonlyArray<{ readonly itemId: string; readonly partId: string }>;
}

interface DesktopBridgeApi extends DesktopFilesApi {
  readonly openSystemSettings: (pane: DesktopSystemSettingsPane) => Promise<boolean>;
  readonly relaunchApp: () => Promise<boolean>;
  readonly setAppIcon: (theme: DesktopIconVariant) => Promise<boolean>;
  readonly setAppearance?: ((appearance: Appearance) => Promise<boolean>) | undefined;
  readonly setLaunchAtLogin: (enabled: boolean) => Promise<boolean>;
  readonly setUnloadOnClose: (enabled: boolean) => Promise<boolean>;
  /** Undefined where the default cannot be chosen, as in development. */
  readonly isDefaultEmailApp?: (() => Promise<boolean | undefined>) | undefined;
  readonly makeDefaultEmailApp?: (() => Promise<boolean>) | undefined;
  readonly setUnreadCount?: ((count: number) => Promise<void>) | undefined;
  readonly getShellPrefs?: (() => Promise<DesktopShellPrefsView>) | undefined;
  readonly confirmPrivilegedAction?:
    | ((input: {
        readonly method: string;
        readonly params: Record<string, unknown>;
      }) => Promise<DesktopConfirmationResult>)
    | undefined;
  readonly savePageAsPdf?: ((name: string) => Promise<boolean>) | undefined;
  readonly openCall?: ((link: string, signIn: string) => Promise<boolean>) | undefined;
  /** Whether macOS has a picker for what to share. */
  readonly canShareScreen?: boolean | undefined;
  readonly prepareScreenShare?: ((what: SharedThing) => Promise<boolean>) | undefined;
  readonly openInCallApp?: ((link: string) => Promise<void>) | undefined;
  readonly takeOpenedLink?: (() => Promise<string | undefined>) | undefined;
  readonly onLinkOpened?: ((listener: () => void) => () => void) | undefined;
  readonly onDraftLinkPointed?: ((listener: (link: PointedLink) => void) => () => void) | undefined;
  readonly takeWindowPicture?: (() => Promise<Uint8Array<ArrayBuffer>>) | undefined;
  readonly checkForUpdates: () => Promise<DesktopUpdateCheckResult>;
  readonly getUpdate?: (() => Promise<DesktopUpdate | undefined>) | undefined;
  readonly onUpdateChanged?: ((listener: () => void) => () => void) | undefined;
  readonly checkReadyUpdate?: (() => Promise<boolean>) | undefined;
  readonly restartToUpdate?: (() => Promise<DesktopRestartAnswer>) | undefined;
  readonly listPrinters: () => Promise<ReadonlyArray<DesktopPrinter>>;
  readonly print: (job: DesktopPrintJob) => Promise<{
    readonly ok: boolean;
    readonly error?: string | undefined;
    readonly isKnown?: boolean | undefined;
  }>;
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

/** Whether a screen can be shared from here. A browser brings its own picker. */
export function canShareScreen(): boolean {
  return !isDesktopHost() || desktopBridge()?.canShareScreen === true;
}

/** Has the next request for a screen give this. Tells whether the system allows it. */
export async function prepareScreenShare(what: SharedThing): Promise<boolean> {
  return (await desktopBridge()?.prepareScreenShare?.(what)) ?? true;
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

/** Opens a call in a window of Airdust, or as a link when Airdust cannot hold that call. */
export async function openDesktopCall(link: string, signIn: string): Promise<void> {
  const openCall = desktopBridge()?.openCall;
  const isOpen = openCall !== undefined && (await openCall(link, signIn).catch(() => false));
  if (!isOpen) openExternalLink(link);
}

/**
 * Opens a call, chat or message in the app of Teams or Slack. Only a Mac without that app gets the
 * browser.
 */
export function openInCallApp(link: string): void {
  const openInApp = desktopBridge()?.openInCallApp;
  if (openInApp === undefined) openExternalLink(link);
  else void openInApp(link);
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

/** Shows a number on the Dock icon, or none for zero. */
export async function setDesktopUnreadCount(count: number): Promise<void> {
  await desktopBridge()?.setUnreadCount?.(count);
}

/** Updates macOS Launch-at-Login registration via the Electron desktop shell. */
export async function setDesktopLaunchAtLogin(enabled: boolean): Promise<boolean> {
  return (await desktopBridge()?.setLaunchAtLogin(enabled)) ?? false;
}

/** Whether macOS opens email links in Airdust. Undefined where that cannot be chosen. */
export async function isDefaultEmailApp(): Promise<boolean | undefined> {
  return desktopBridge()?.isDefaultEmailApp?.();
}

/** Asks macOS to open email links in Airdust. Tells whether macOS took the request. */
export async function makeDefaultEmailApp(): Promise<boolean> {
  return (await desktopBridge()?.makeDefaultEmailApp?.()) ?? false;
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

/** Calls back with the newer version that is known now, and each time that changes. */
export function followDesktopUpdate(
  onChange: (update: DesktopUpdate | undefined) => void,
): () => void {
  const { getUpdate, onUpdateChanged } = desktopBridge() ?? {};
  if (getUpdate === undefined || onUpdateChanged === undefined) return () => undefined;
  const read = () => void getUpdate().then(onChange, () => undefined);
  read();
  return onUpdateChanged(read);
}

/** Whether the update that waits is still whole. Takes a few seconds. */
export async function checkDesktopUpdate(): Promise<boolean> {
  return (await desktopBridge()?.checkReadyUpdate?.()) ?? false;
}

/** Opens Airdust again as the newer version, unless something still has to go out. */
export async function restartDesktopToUpdate(): Promise<DesktopRestartAnswer> {
  return (await desktopBridge()?.restartToUpdate?.()) ?? "failed";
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

/** Takes a JPEG of what the window shows. Null outside the desktop app. */
export async function takeDesktopWindowPicture(): Promise<Uint8Array<ArrayBuffer> | null> {
  return (await desktopBridge()?.takeWindowPicture?.()) ?? null;
}

/** Saves the page as it prints in Downloads, or lets a browser print it. Tells whether it is saved. */
export async function saveDesktopPageAsPdf(name: string): Promise<boolean> {
  const save = desktopBridge()?.savePageAsPdf;
  if (save !== undefined) return save(name);
  window.print();
  return false;
}

/** Calls back with every link for Airdust that is opened in another app. */
export function followOpenedLinks(onOpen: (link: string) => void): () => void {
  const { takeOpenedLink, onLinkOpened } = desktopBridge() ?? {};
  if (takeOpenedLink === undefined || onLinkOpened === undefined) return () => undefined;
  const take = () =>
    void takeOpenedLink().then((link) => {
      if (link === undefined) return;
      onOpen(link);
      take();
    });
  take();
  return onLinkOpened(take);
}

/** Calls back for a right click on a link in a draft, unless the word there is misspelled. */
export function watchDraftLinks(onPoint: (link: PointedLink) => void): () => void {
  return desktopBridge()?.onDraftLinkPointed?.(onPoint) ?? (() => undefined);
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

/** What the desktop app can do with the file of a mail or chat message. */
export function desktopFiles(): DesktopFilesApi | undefined {
  return desktopBridge();
}

/** Lists the printers of this Mac, the usual one first. Empty outside the desktop app. */
export async function listDesktopPrinters(): Promise<ReadonlyArray<DesktopPrinter>> {
  return (await desktopBridge()?.listPrinters()) ?? [];
}

/** Prints a page and files on a printer of this Mac. */
export async function printOnDesktop(job: DesktopPrintJob): Promise<void> {
  const bridge = desktopBridge();
  if (bridge === undefined) throw new KnownFailure("Printing needs the Mac app");
  const result = await bridge.print(job);
  if (!result.ok) throw readFailure(result, "Could not print");
}
