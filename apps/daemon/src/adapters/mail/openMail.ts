// @effect-diagnostics nodeBuiltinImport:off globalTimers:off globalDate:off
import * as NodeChildProcess from "node:child_process";

import type { MailScriptRunner, MailScriptRunResult } from "./mailScripting.ts";

const START_TIMEOUT_MS = 20_000;
const START_INTERVAL_MS = 500;

/** Starts Mail hidden, and says whether macOS accepted that. */
function openMailInBackground(): Promise<boolean> {
  return new Promise((resolve) => {
    NodeChildProcess.execFile(
      "/usr/bin/open",
      ["-g", "-j", "-b", "com.apple.mail"],
      { timeout: START_TIMEOUT_MS },
      (error) => resolve(error === null),
    );
  });
}

/**
 * Runs a script the user asked for, starting Mail hidden in the background when it is closed.
 * `isCurrent` is asked once Mail is there, and stops the script when it no longer applies.
 */
export async function runScriptWithMailOpen(
  runner: MailScriptRunner,
  source: string,
  timeoutMs: number,
  isCurrent: () => boolean,
): Promise<MailScriptRunResult> {
  const deadline = Date.now() + START_TIMEOUT_MS;
  let result = await runner.runAppleScript(source, timeoutMs, isCurrent);
  if (result.ok || result.reason !== "mail_not_running") return result;
  if (!(await openMailInBackground())) return result;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, START_INTERVAL_MS));
    result = await runner.runAppleScript(source, timeoutMs, isCurrent);
    if (result.ok || result.reason !== "mail_not_running") return result;
  }
  return result;
}
