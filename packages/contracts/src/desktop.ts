import * as Schema from "effect/Schema";

import { NonEmptyString } from "./baseSchemas.ts";

/** What the desktop shell hands its server on file descriptor 3 at launch. */
export const ServerBootstrap = Schema.Struct({
  port: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65535 })),
  token: NonEmptyString,
});
export type ServerBootstrap = typeof ServerBootstrap.Type;

export interface DesktopServerConnection {
  readonly socketUrl: string;
}

export type DesktopUnsubscribe = () => void;

export type DesktopUpdateStatus =
  | "disabled"
  | "idle"
  | "checking"
  | "available"
  | "downloading"
  | "downloaded"
  | "upToDate"
  | "error";

/** Current auto-update state exposed from the desktop shell to the renderer. */
export interface DesktopUpdateState {
  readonly status: DesktopUpdateStatus;
  readonly currentVersion: string;
  readonly availableVersion: string | null;
  readonly downloadedVersion: string | null;
  readonly progressPercent: number | null;
  readonly message: string | null;
}

/** Whether Teamdust starts automatically when the user logs in on macOS. */
export interface DesktopLaunchAtLogin {
  readonly enabled: boolean;
  readonly needsApproval: boolean;
  readonly canChange: boolean;
}

/** The `teamdust` command line tool bundled inside the packaged app. */
export interface DesktopCommandLineTool {
  readonly path: string | null;
  readonly linkedAt: string | null;
  readonly problem: string | null;
}

export interface DesktopNotificationTarget {
  readonly conversationId: string;
  readonly tenantId?: string;
  readonly messageId?: string;
  readonly rootMessageId?: string;
}

export interface DesktopNotificationReply {
  readonly conversationId: string;
  readonly tenantId?: string;
  readonly messageId?: string;
  readonly rootMessageId?: string;
  readonly reply: string;
}

/** Active call summary mirrored to the desktop menu bar tray. */
export interface DesktopCallTrayActiveCall {
  readonly title: string;
  readonly muted: boolean;
  readonly phase: string;
}

/** Imminent meeting summary mirrored to the desktop menu bar tray. */
export interface DesktopCallTrayNextMeeting {
  readonly title: string;
  readonly joinUrl: string;
  readonly startsInMinutes: number;
}

/** State mirrored from the renderer to the desktop call tray controller. */
export interface DesktopCallTrayState {
  readonly activeCall: DesktopCallTrayActiveCall | null;
  readonly nextMeeting: DesktopCallTrayNextMeeting | null;
}

/** Action dispatched from the desktop call tray or global mute shortcut. */
export type DesktopCallTrayAction =
  | { readonly kind: "toggleMute" }
  | { readonly kind: "expandCall" }
  | { readonly kind: "leaveCall" }
  | { readonly kind: "joinMeeting"; readonly joinUrl: string; readonly title: string };

/** Whether Teamdust can read Microsoft Teams 2's local session data on this Mac. */
export type DesktopTeamsDataAccess =
  | "readable"
  | "fullDiskAccessRequired"
  | "teamsNotFound"
  | "unreadable";

/** MacOS Notification Center allowance for an app bundle. */
export type DesktopNotificationAllowance = "allowed" | "notAsked" | "denied" | "unknown";

/** MacOS privacy permission status for microphone or camera capture. */
export type DesktopMediaAccess = "granted" | "not-determined" | "denied" | "restricted" | "unknown";

/** MacOS System Settings panes Teamdust setup can open directly. */
export type DesktopSettingsPane =
  | "fullDiskAccess"
  | "teamdustNotifications"
  | "teamsNotifications"
  | "microphone"
  | "camera";

/** Snapshot of macOS permissions and one-time onboarding state from the desktop shell. */
export interface DesktopSetupStatus {
  readonly platform: "darwin" | "other";
  readonly completed: boolean;
  readonly teamsData: DesktopTeamsDataAccess;
  readonly keychainCached: boolean;
  readonly notifications: {
    readonly app: DesktopNotificationAllowance;
    readonly teams: DesktopNotificationAllowance;
  };
  readonly microphone: DesktopMediaAccess;
  readonly camera: DesktopMediaAccess;
}

/** Result of unlocking the Microsoft Teams Safe Storage entry in macOS Keychain. */
export interface DesktopKeychainUnlockResult {
  readonly ok: boolean;
  readonly error: string | null;
}

/** Exposed to the renderer as `window.teamdustDesktop` by the desktop preload. */
export interface DesktopBridge {
  readonly getServerConnection: () => DesktopServerConnection | null;
  readonly openExternal: (url: string) => Promise<boolean>;
  readonly showNotification: (options: {
    readonly title: string;
    readonly body: string;
    readonly conversationId?: string;
    readonly tenantId?: string;
    readonly messageId?: string;
    readonly rootMessageId?: string;
    readonly allowReply?: boolean;
  }) => void;
  readonly onNotificationClick: (
    listener: (target: DesktopNotificationTarget) => void,
  ) => DesktopUnsubscribe;
  readonly onNotificationReply: (
    listener: (payload: DesktopNotificationReply) => void,
  ) => DesktopUnsubscribe;
  readonly onNotificationMarkRead: (
    listener: (target: DesktopNotificationTarget) => void,
  ) => DesktopUnsubscribe;
  readonly onSystemResume: (listener: () => void) => DesktopUnsubscribe;
  readonly setBadgeCount: (count: number) => void;
  readonly getAppUpdateState: () => Promise<DesktopUpdateState>;
  readonly onAppUpdateState: (listener: (state: DesktopUpdateState) => void) => DesktopUnsubscribe;
  readonly checkForAppUpdates: () => Promise<DesktopUpdateState>;
  readonly installAppUpdate: () => Promise<boolean>;
  readonly getLaunchAtLogin: () => Promise<DesktopLaunchAtLogin>;
  readonly setLaunchAtLogin: (enabled: boolean) => Promise<DesktopLaunchAtLogin>;
  readonly getCommandLineTool: () => Promise<DesktopCommandLineTool>;
  readonly linkCommandLineTool: () => Promise<DesktopCommandLineTool>;
  readonly syncCallTrayState: (state: DesktopCallTrayState) => void;
  readonly onCallTrayAction: (
    listener: (action: DesktopCallTrayAction) => void,
  ) => DesktopUnsubscribe;
  readonly getSetupStatus: () => Promise<DesktopSetupStatus>;
  readonly openSystemSettings: (pane: DesktopSettingsPane) => Promise<boolean>;
  readonly openTeamsApp: () => Promise<boolean>;
  readonly unlockTeamsKeychain: () => Promise<DesktopKeychainUnlockResult>;
  readonly allowNotifications: () => Promise<DesktopSetupStatus>;
  readonly requestMediaAccess: (kind: "microphone" | "camera") => Promise<DesktopSetupStatus>;
  readonly completeSetup: () => Promise<DesktopSetupStatus>;
  readonly relaunchApp: () => void;
}
