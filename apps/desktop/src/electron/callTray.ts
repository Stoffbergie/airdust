import * as Electron from "electron";

import type { DesktopCallTrayAction, DesktopCallTrayState } from "@teamdust/contracts";

const GLOBAL_MUTE_ACCELERATOR = "CommandOrControl+Shift+M";

const CALL_TRAY_ICON_1X_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAARElEQVR42mNgGOwgFYrJAioMDAz/oViFHAPUkAxQg4qVQvml2DSgS2IzYBmUvwybAeiSI9EAigOR4mikekKiOCnTBwAAIZI3AxHvdIcAAAAASUVORK5CYII=";

const CALL_TRAY_ICON_2X_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAZklEQVR42u3WwQkAIAgF0L+Qm7ROa7dCXTpFkFRmxf/gtR4IKsAwDycCSLXi6c8FQG5KTgJCBxBuBJi1SQNYatNIrgFMt0kjNwXsepwAAgh4F+A+iNxH8RXL6It1/PdJ5n6UMsy2FCgR2KH8+g5PAAAAAElFTkSuQmCC";

/** Configuration for the desktop menu bar call tray controller. */
export interface CallTrayControllerOptions {
  readonly onAction: (action: DesktopCallTrayAction) => void;
}

/** Manages the on-demand call menu bar tray and global mute shortcut. */
export interface CallTrayController {
  readonly update: (state: DesktopCallTrayState) => void;
  readonly dispose: () => void;
}

function parseActiveCall(raw: unknown): DesktopCallTrayState["activeCall"] | undefined {
  if (raw === null) return null;
  if (typeof raw !== "object") return undefined;
  const candidate = raw as Record<string, unknown>;
  if (
    typeof candidate.title !== "string" ||
    typeof candidate.muted !== "boolean" ||
    typeof candidate.phase !== "string"
  ) {
    return undefined;
  }
  return { title: candidate.title, muted: candidate.muted, phase: candidate.phase };
}

function parseNextMeeting(raw: unknown): DesktopCallTrayState["nextMeeting"] | undefined {
  if (raw === null) return null;
  if (typeof raw !== "object") return undefined;
  const candidate = raw as Record<string, unknown>;
  if (
    typeof candidate.title !== "string" ||
    typeof candidate.joinUrl !== "string" ||
    typeof candidate.startsInMinutes !== "number" ||
    !Number.isFinite(candidate.startsInMinutes)
  ) {
    return undefined;
  }
  return {
    title: candidate.title,
    joinUrl: candidate.joinUrl,
    startsInMinutes: candidate.startsInMinutes,
  };
}

/** Validates an untrusted IPC payload for the desktop call tray state. */
export function parseCallTrayState(raw: unknown): DesktopCallTrayState | null {
  if (raw === null || typeof raw !== "object") return null;
  const candidate = raw as Record<string, unknown>;
  const activeCall = parseActiveCall(candidate.activeCall);
  const nextMeeting = parseNextMeeting(candidate.nextMeeting);
  if (activeCall === undefined || nextMeeting === undefined) return null;
  return { activeCall, nextMeeting };
}

function createCallTrayIcon(): Electron.NativeImage {
  const image = Electron.nativeImage.createFromDataURL(CALL_TRAY_ICON_1X_DATA_URL);
  image.addRepresentation({
    scaleFactor: 2,
    width: 16,
    height: 16,
    dataURL: CALL_TRAY_ICON_2X_DATA_URL,
  });
  image.setTemplateImage(true);
  return image;
}

function formatMeetingTiming(startsInMinutes: number): string {
  const rounded = Math.round(startsInMinutes);
  if (rounded <= 0) return "now";
  return `in ${rounded}m`;
}

function formatTrayTitle(state: DesktopCallTrayState): string {
  if (state.activeCall !== null) {
    return state.activeCall.muted ? "Muted" : "In call";
  }
  if (state.nextMeeting !== null) {
    return `Join ${formatMeetingTiming(state.nextMeeting.startsInMinutes)}`;
  }
  return "";
}

function formatTrayTooltip(state: DesktopCallTrayState): string {
  if (state.activeCall !== null) {
    const status = state.activeCall.muted ? "Muted" : "In call";
    const title = state.activeCall.title.trim();
    return title.length > 0 ? `${title} (${status})` : `Teamdust (${status})`;
  }
  if (state.nextMeeting !== null) {
    const title = state.nextMeeting.title.trim() || "Upcoming meeting";
    return `Join ${title} (${formatMeetingTiming(state.nextMeeting.startsInMinutes)})`;
  }
  return "Teamdust";
}

/** Creates an on-demand call tray controller that stays invisible when idle. */
export function createCallTrayController(options: CallTrayControllerOptions): CallTrayController {
  let tray: Electron.Tray | null = null;
  let muteShortcutRegistered = false;
  let sleepBlockerId: number | null = null;
  let disposed = false;
  let currentState: DesktopCallTrayState = { activeCall: null, nextMeeting: null };

  const startSleepBlocker = (): void => {
    if (sleepBlockerId !== null || disposed) return;
    try {
      sleepBlockerId = Electron.powerSaveBlocker.start("prevent-display-sleep");
    } catch {
      sleepBlockerId = null;
    }
  };

  const stopSleepBlocker = (): void => {
    if (sleepBlockerId === null) return;
    const id = sleepBlockerId;
    sleepBlockerId = null;
    try {
      if (Electron.powerSaveBlocker.isStarted(id)) {
        Electron.powerSaveBlocker.stop(id);
      }
    } catch {}
  };

  const registerMuteShortcut = (): void => {
    if (muteShortcutRegistered || disposed) return;
    try {
      if (Electron.globalShortcut.isRegistered(GLOBAL_MUTE_ACCELERATOR)) return;
      muteShortcutRegistered = Electron.globalShortcut.register(GLOBAL_MUTE_ACCELERATOR, () => {
        options.onAction({ kind: "toggleMute" });
      });
    } catch {
      muteShortcutRegistered = false;
    }
  };

  const unregisterMuteShortcut = (): void => {
    if (!muteShortcutRegistered) return;
    muteShortcutRegistered = false;
    try {
      if (Electron.globalShortcut.isRegistered(GLOBAL_MUTE_ACCELERATOR)) {
        Electron.globalShortcut.unregister(GLOBAL_MUTE_ACCELERATOR);
      }
    } catch {}
  };

  const destroyTray = (): void => {
    if (tray === null) return;
    if (!tray.isDestroyed()) {
      tray.destroy();
    }
    tray = null;
  };

  const ensureTray = (): Electron.Tray => {
    if (tray !== null && !tray.isDestroyed()) return tray;
    const created = new Electron.Tray(createCallTrayIcon());
    created.on("double-click", () => {
      if (currentState.activeCall === null) return;
      options.onAction({ kind: "expandCall" });
    });
    tray = created;
    return created;
  };

  const buildMenu = (state: DesktopCallTrayState): Electron.Menu => {
    const items: Array<Electron.MenuItemConstructorOptions> = [];
    if (state.activeCall !== null) {
      const activeCallTitle = state.activeCall.title.trim() || "Active call";
      items.push(
        { label: activeCallTitle, enabled: false },
        {
          label: state.activeCall.muted ? "Unmute Microphone" : "Mute Microphone",
          click: () => {
            options.onAction({ kind: "toggleMute" });
          },
        },
        {
          label: "Return to Call",
          click: () => {
            options.onAction({ kind: "expandCall" });
          },
        },
        { type: "separator" },
        {
          label: "Leave Call",
          click: () => {
            options.onAction({ kind: "leaveCall" });
          },
        },
      );
    }

    if (state.nextMeeting !== null) {
      if (items.length > 0) {
        items.push({ type: "separator" });
      }
      const nextMeeting = state.nextMeeting;
      const timing = formatMeetingTiming(nextMeeting.startsInMinutes);
      items.push({
        label: `Join ${nextMeeting.title} (${timing})`,
        click: () => {
          options.onAction({
            kind: "joinMeeting",
            joinUrl: nextMeeting.joinUrl,
            title: nextMeeting.title,
          });
        },
      });
    }

    return Electron.Menu.buildFromTemplate(items);
  };

  const update = (state: DesktopCallTrayState): void => {
    if (disposed) return;
    currentState = state;

    if (state.activeCall === null) {
      unregisterMuteShortcut();
      stopSleepBlocker();
    } else {
      registerMuteShortcut();
      startSleepBlocker();
    }

    if (state.activeCall === null && state.nextMeeting === null) {
      destroyTray();
      return;
    }

    const activeTray = ensureTray();
    if (process.platform === "darwin") {
      activeTray.setTitle(formatTrayTitle(state));
    }
    activeTray.setToolTip(formatTrayTooltip(state));
    activeTray.setContextMenu(buildMenu(state));
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    currentState = { activeCall: null, nextMeeting: null };
    unregisterMuteShortcut();
    stopSleepBlocker();
    destroyTray();
  };

  return { update, dispose };
}
