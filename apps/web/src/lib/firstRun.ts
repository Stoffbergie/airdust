import type { SystemPermissionsState } from "./workspaceTypes.ts";

const STEP_KEY = "airdust.firstRunStep";

/** The steps of the welcome that a new Mac goes through. */
export type FirstRunStep =
  | "welcome"
  | "mac"
  | "switch"
  | "calendar"
  | "found"
  | "whatsapp"
  | "notify"
  | "look"
  | "sync"
  | "clear";

const STEPS: ReadonlyArray<FirstRunStep> = [
  "welcome",
  "mac",
  "switch",
  "calendar",
  "found",
  "whatsapp",
  "notify",
  "look",
  "sync",
  "clear",
];

/** Reads where the welcome was, as macOS may close Airdust before its switch counts. */
export function readFirstRunStep(): FirstRunStep {
  try {
    const inSession = window.sessionStorage.getItem(STEP_KEY);
    const sessionStep = STEPS.find((step) => step === inSession);
    if (sessionStep !== undefined) return sessionStep;
    return window.localStorage.getItem(STEP_KEY) === "switch" ? "switch" : "welcome";
  } catch {
    return "welcome";
  }
}

export function saveFirstRunStep(step: FirstRunStep | null): void {
  try {
    if (step === null) {
      window.sessionStorage.removeItem(STEP_KEY);
      window.localStorage.removeItem(STEP_KEY);
      return;
    }
    window.sessionStorage.setItem(STEP_KEY, step);
    if (step === "switch") window.localStorage.setItem(STEP_KEY, step);
    else window.localStorage.removeItem(STEP_KEY);
  } catch {
    void 0;
  }
}

export function canReadMac(permissions: SystemPermissionsState): boolean {
  return permissions.fullDiskAccess !== "denied";
}

/** Whether macOS never asked about the calendar. It asks once, so later a click changes nothing. */
export function canAskForCalendar(permissions: SystemPermissionsState): boolean {
  return permissions.calendar === "unknown";
}
