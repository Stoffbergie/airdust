// @effect-diagnostics nodeBuiltinImport:off
import * as NodeChildProcess from "node:child_process";

import * as Electron from "electron";

/** Whether the owner of this Mac approved, or why not. */
export type OwnerApproval =
  | { readonly approved: true }
  | { readonly approved: false; readonly cancelled: boolean; readonly error: string };

/** The daemon forgets a request after a minute, so an answer that comes later is of no use. */
const PASSWORD_PROMPT_TIMEOUT_MS = 60_000;

const CANCELLED: OwnerApproval = {
  approved: false,
  cancelled: true,
  error: "Confirmation cancelled",
};

const PASSWORD_PROBLEMS: ReadonlyMap<string, string> = new Map([
  ["no-password\n", "This Mac has no login password, so set one in System Settings first"],
  ["rejected\n", "The password was not accepted, so nothing changed"],
]);

function refuse(error: string): OwnerApproval {
  return { approved: false, cancelled: false, error };
}

/**
 * Has macOS ask for the login password through the bundled helper. Only the word `approved` from a
 * helper that ended well counts. The password itself never reaches Airdust.
 */
function askForPassword(helperPath: string, reason: string): Promise<OwnerApproval> {
  return new Promise((resolve) => {
    const helper = NodeChildProcess.execFile(
      helperPath,
      { timeout: PASSWORD_PROMPT_TIMEOUT_MS, killSignal: "SIGKILL" },
      (failure, answer) => {
        if (failure === null && answer === "approved\n") {
          resolve({ approved: true });
        } else if (answer === "cancelled\n") {
          resolve(CANCELLED);
        } else if (failure?.killed === true) {
          resolve(refuse("The password prompt was open for too long, so nothing changed"));
        } else {
          resolve(
            refuse(
              PASSWORD_PROBLEMS.get(answer) ??
                "Your Mac password could not be checked, so nothing changed",
            ),
          );
        }
      },
    );
    helper.stdin?.on("error", () => undefined);
    helper.stdin?.end(reason);
  });
}

/** Asks the owner of this Mac to approve with Touch ID, or the login password without Touch ID. */
export async function askOwner(helperPath: string, reason: string): Promise<OwnerApproval> {
  if (!Electron.systemPreferences.canPromptTouchID()) return askForPassword(helperPath, reason);
  try {
    await Electron.systemPreferences.promptTouchID(reason);
    return { approved: true };
  } catch {
    return CANCELLED;
  }
}
