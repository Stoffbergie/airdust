import type { DesktopSetupStatus } from "@teamdust/contracts";

export type SetupStepId = "fullDiskAccess" | "keychain" | "notifications" | "media";

export interface SetupSessionProbe {
  readonly status: "idle" | "checking" | "ready" | "empty" | "error";
  readonly accounts: ReadonlyArray<string>;
  readonly error: string | null;
}

export interface SetupFlowInputs {
  readonly status: DesktopSetupStatus;
  readonly seenSteps: ReadonlyArray<SetupStepId>;
  readonly continuedSteps: ReadonlyArray<SetupStepId>;
  readonly sessionReady: boolean;
}

function isContinued(inputs: SetupFlowInputs, step: SetupStepId): boolean {
  return inputs.continuedSteps.includes(step);
}

function isSeen(inputs: SetupFlowInputs, step: SetupStepId): boolean {
  return inputs.seenSteps.includes(step);
}

function needsFullDiskAccessStep(inputs: SetupFlowInputs): boolean {
  if (inputs.status.teamsData === "fullDiskAccessRequired") return true;
  return isSeen(inputs, "fullDiskAccess") && !isContinued(inputs, "fullDiskAccess");
}

function needsKeychainStep(inputs: SetupFlowInputs): boolean {
  if (!inputs.status.keychainCached) return true;
  if (inputs.status.completed && !isSeen(inputs, "keychain")) return false;
  if (!inputs.sessionReady) return true;
  return isSeen(inputs, "keychain") && !isContinued(inputs, "keychain");
}

function needsNotificationsStep(inputs: SetupFlowInputs): boolean {
  if (inputs.status.completed || isContinued(inputs, "notifications")) return false;
  if (isSeen(inputs, "notifications")) return true;
  return (
    inputs.status.notifications.app !== "allowed" || inputs.status.notifications.teams === "allowed"
  );
}

function needsMediaStep(inputs: SetupFlowInputs): boolean {
  if (inputs.status.completed || isContinued(inputs, "media")) return false;
  if (isSeen(inputs, "media")) return true;
  return inputs.status.microphone !== "granted" || inputs.status.camera !== "granted";
}

/**
 * Resolves which onboarding or permission blocker step should currently be shown, or null when
 * ready.
 */
export function resolveActiveSetupStep(inputs: SetupFlowInputs): SetupStepId | null {
  if (needsFullDiskAccessStep(inputs)) return "fullDiskAccess";
  if (inputs.status.teamsData !== "readable") return null;
  if (needsKeychainStep(inputs)) return "keychain";
  if (needsNotificationsStep(inputs)) return "notifications";
  if (needsMediaStep(inputs)) return "media";
  return null;
}

/** Computes the visible stepper sequence for the current setup session. */
export function resolveSessionSetupSteps(
  inputs: SetupFlowInputs,
  active: SetupStepId,
): ReadonlyArray<SetupStepId> {
  const ordered: Array<SetupStepId> = [];
  const include = (step: SetupStepId, needed: boolean) => {
    if (step === active || isSeen(inputs, step) || needed) ordered.push(step);
  };
  include("fullDiskAccess", inputs.status.teamsData === "fullDiskAccessRequired");
  include("keychain", !inputs.status.keychainCached || !inputs.sessionReady);
  include("notifications", needsNotificationsStep(inputs));
  include("media", needsMediaStep(inputs));
  return ordered;
}

const PREVIEW_STATES: Record<string, DesktopSetupStatus> = {
  fullDiskAccess: {
    platform: "darwin",
    completed: false,
    teamsData: "fullDiskAccessRequired",
    keychainCached: false,
    notifications: { app: "notAsked", teams: "allowed" },
    microphone: "not-determined",
    camera: "not-determined",
  },
  keychain: {
    platform: "darwin",
    completed: false,
    teamsData: "readable",
    keychainCached: false,
    notifications: { app: "notAsked", teams: "allowed" },
    microphone: "not-determined",
    camera: "not-determined",
  },
  notifications: {
    platform: "darwin",
    completed: false,
    teamsData: "readable",
    keychainCached: true,
    notifications: { app: "notAsked", teams: "allowed" },
    microphone: "not-determined",
    camera: "not-determined",
  },
  media: {
    platform: "darwin",
    completed: false,
    teamsData: "readable",
    keychainCached: true,
    notifications: { app: "allowed", teams: "denied" },
    microphone: "not-determined",
    camera: "not-determined",
  },
  teamsNotFound: {
    platform: "darwin",
    completed: false,
    teamsData: "teamsNotFound",
    keychainCached: false,
    notifications: { app: "notAsked", teams: "unknown" },
    microphone: "not-determined",
    camera: "not-determined",
  },
};

/**
 * Returns a synthetic setup snapshot when `?setupPreview=<scenario>` is set for browser
 * verification.
 */
export function readSetupPreviewScenario(): DesktopSetupStatus | null {
  if (typeof window === "undefined") return null;
  const name = new URLSearchParams(window.location.search).get("setupPreview");
  if (name === null) return null;
  return PREVIEW_STATES[name] ?? null;
}
