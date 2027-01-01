import * as Electron from "electron";

import type { NOTIFYING_APP_IDS } from "@airdust/shared/notifications/notifyingApps";

/** The first macOS whose own picker lets the person choose what to share. */
const FIRST_WITH_SCREEN_PICKER = 15;

Electron.contextBridge.exposeInMainWorld("__AIRDUST_DESKTOP__", true);
Electron.contextBridge.exposeInMainWorld("__AIRDUST_DESKTOP_API__", {
  openSystemSettings: (
    pane:
      | "full-disk-access"
      | "accessibility"
      | "calendars"
      | "reminders"
      | "camera"
      | "microphone"
      | "screen"
      | "notifications"
      | `notifications-${keyof typeof NOTIFYING_APP_IDS}`,
  ): Promise<boolean> => Electron.ipcRenderer.invoke("airdust:open-system-settings", pane),
  relaunchApp: (): Promise<boolean> => Electron.ipcRenderer.invoke("airdust:relaunch-app"),
  setAppIcon: (theme: "cobalt" | "carbon" | "stone"): Promise<boolean> =>
    Electron.ipcRenderer.invoke("airdust:set-app-icon", theme),
  setUnreadCount: (count: number): Promise<void> =>
    Electron.ipcRenderer.invoke("airdust:set-unread-count", count),
  setAppearance: (appearance: "auto" | "light" | "dark"): Promise<boolean> =>
    Electron.ipcRenderer.invoke("airdust:set-appearance", appearance),
  setLaunchAtLogin: (enabled: boolean): Promise<boolean> =>
    Electron.ipcRenderer.invoke("airdust:set-launch-at-login", enabled),
  isDefaultEmailApp: (): Promise<boolean | undefined> =>
    Electron.ipcRenderer.invoke("airdust:is-default-email-app"),
  makeDefaultEmailApp: (): Promise<boolean> =>
    Electron.ipcRenderer.invoke("airdust:make-default-email-app"),
  setUnloadOnClose: (enabled: boolean): Promise<boolean> =>
    Electron.ipcRenderer.invoke("airdust:set-unload-on-close", enabled),
  getShellPrefs: (): Promise<{
    readonly appIcon: "cobalt" | "carbon" | "stone";
    readonly unloadOnClose: boolean;
    readonly launchAtLogin: boolean;
  }> => Electron.ipcRenderer.invoke("airdust:get-shell-prefs"),
  confirmPrivilegedAction: (input: {
    readonly method: string;
    readonly params: Record<string, unknown>;
  }): Promise<{
    readonly ok: boolean;
    readonly result?: unknown;
    readonly error?: string | undefined;
    readonly isKnown?: boolean | undefined;
  }> => Electron.ipcRenderer.invoke("airdust:confirm-privileged-action", input),
  savePageAsPdf: (name: string): Promise<boolean> =>
    Electron.ipcRenderer.invoke("airdust:save-page-as-pdf", name),
  takeWindowPicture: (): Promise<Uint8Array> =>
    Electron.ipcRenderer.invoke("airdust:take-window-picture"),
  openCall: (link: string, signIn: string): Promise<boolean> =>
    Electron.ipcRenderer.invoke("airdust:open-call", link, signIn),
  canShareScreen:
    process.platform === "darwin" &&
    Number.parseInt(process.getSystemVersion(), 10) >= FIRST_WITH_SCREEN_PICKER,
  prepareScreenShare: (what: "window" | "screen"): Promise<boolean> =>
    Electron.ipcRenderer.invoke("airdust:prepare-screen-share", what),
  openInCallApp: (link: string): Promise<void> =>
    Electron.ipcRenderer.invoke("airdust:open-in-call-app", link),
  takeOpenedLink: (): Promise<string | undefined> =>
    Electron.ipcRenderer.invoke("airdust:take-opened-link"),
  onLinkOpened: (listener: () => void): (() => void) => {
    const tell = () => listener();
    Electron.ipcRenderer.on("airdust:link-opened", tell);
    return () => Electron.ipcRenderer.off("airdust:link-opened", tell);
  },
  onDraftLinkPointed: (
    listener: (link: { readonly href: string; readonly x: number; readonly y: number }) => void,
  ): (() => void) => {
    const tell = (_event: unknown, link: Parameters<typeof listener>[0]) => listener(link);
    Electron.ipcRenderer.on("airdust:draft-link-pointed", tell);
    return () => Electron.ipcRenderer.off("airdust:draft-link-pointed", tell);
  },
  checkForUpdates: (): Promise<{
    readonly status: "up_to_date" | "update_available" | "error";
    readonly currentVersion: string;
    readonly latestVersion?: string | undefined;
    readonly isByHand?: boolean | undefined;
  }> => Electron.ipcRenderer.invoke("airdust:check-updates"),
  getUpdate: (): Promise<{ readonly version: string; readonly isReady: boolean } | undefined> =>
    Electron.ipcRenderer.invoke("airdust:get-update"),
  onUpdateChanged: (listener: () => void): (() => void) => {
    const tell = () => listener();
    Electron.ipcRenderer.on("airdust:update-changed", tell);
    return () => Electron.ipcRenderer.off("airdust:update-changed", tell);
  },
  checkReadyUpdate: (): Promise<boolean> =>
    Electron.ipcRenderer.invoke("airdust:check-ready-update"),
  restartToUpdate: (): Promise<"restarting" | "unsent" | "failed"> =>
    Electron.ipcRenderer.invoke("airdust:restart-to-update"),
  openAttachment: (input: {
    readonly itemId: string;
    readonly partId: string;
    readonly mode: "quickLook" | "open";
  }): Promise<{
    readonly ok: boolean;
    readonly filename?: string | undefined;
    readonly action?: "quickLook" | "opened" | "revealed" | undefined;
    readonly error?: string | undefined;
    readonly isCancelled?: boolean | undefined;
    readonly isRefused?: boolean | undefined;
    readonly isKnown?: boolean | undefined;
  }> => Electron.ipcRenderer.invoke("airdust:open-attachment", input),
  saveAttachment: (input: {
    readonly itemId: string;
    readonly partId: string;
  }): Promise<{
    readonly ok: boolean;
    readonly filename?: string | undefined;
    readonly error?: string | undefined;
    readonly isCancelled?: boolean | undefined;
    readonly isRefused?: boolean | undefined;
    readonly isKnown?: boolean | undefined;
    readonly settings?: "files-and-folders" | undefined;
  }> => Electron.ipcRenderer.invoke("airdust:save-attachment", input),
  listPrinters: (): Promise<ReadonlyArray<{ readonly id: string; readonly name: string }>> =>
    Electron.ipcRenderer.invoke("airdust:list-printers"),
  print: (job: {
    readonly html: string;
    readonly name: string;
    readonly printerId: string;
    readonly copies: number;
    readonly isTwoSided: boolean;
    readonly isColour: boolean;
    readonly attachments: ReadonlyArray<{ readonly itemId: string; readonly partId: string }>;
  }): Promise<{ readonly ok: boolean; readonly error?: string | undefined }> =>
    Electron.ipcRenderer.invoke("airdust:print", job),
  cancelAttachment: (input: { readonly itemId: string; readonly partId: string }): Promise<void> =>
    Electron.ipcRenderer.invoke("airdust:cancel-attachment", input),
  onAttachmentProgress: (listener: (progress: unknown) => void): void => {
    Electron.ipcRenderer.on("airdust:attachment-progress", (_event, progress: unknown) =>
      listener(progress),
    );
  },
});
