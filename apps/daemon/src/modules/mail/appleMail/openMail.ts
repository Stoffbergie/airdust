// @effect-diagnostics nodeBuiltinImport:off globalTimers:off globalDate:off
import * as NodeTimersPromises from "node:timers/promises";

import { waitUntil } from "../../../mac/macApp.ts";
import { startInBackground } from "../../../mac/quietLauncher.ts";
import { isMaildustRunning, isMailRunning, MAIL_BUNDLE_ID } from "./mailProcess.ts";
import type { MailScriptRunner, MailScriptRunResult } from "./mailScripting.ts";

const START_TIMEOUT_MS = 20_000;
const START_INTERVAL_MS = 500;
const MAILDUST_RESTART_MS = 5000;

let runningStart: Promise<boolean> | undefined;

/** Starts Mail out of sight when it is closed, and says whether macOS accepted that. */
export function startMailInBackground(): Promise<boolean> {
  runningStart ??= startInBackground("Mail", MAIL_BUNDLE_ID).finally(() => {
    runningStart = undefined;
  });
  return runningStart;
}

/**
 * Starts Mail when it is closed for longer than Maildust takes to restart it. Opening it at the
 * same moment as Maildust could bring its Dock icon back.
 */
export async function startMailIfClosed(): Promise<boolean> {
  const isBack = async () =>
    (await isMaildustRunning()) && (await waitUntil(isMailRunning, MAILDUST_RESTART_MS));
  return (await isMailRunning()) || (await isBack()) || startMailInBackground();
}

/**
 * Runs a script the user asked for, starting Mail in the background when it is closed. `isCurrent`
 * is asked once Mail is there, and stops the script when it no longer applies.
 */
export async function runScriptWithMailOpen(
  runner: MailScriptRunner,
  source: string,
  timeoutMs: number | undefined,
  isCurrent: () => boolean,
): Promise<MailScriptRunResult> {
  let result = await runner.runAppleScript(source, timeoutMs, isCurrent);
  if (result.ok || result.reason !== "mail_not_running") return result;
  if (!isCurrent()) return { ok: false, reason: "outdated" };
  if (!(await startMailIfClosed())) return result;
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await NodeTimersPromises.setTimeout(START_INTERVAL_MS);
    result = await runner.runAppleScript(source, timeoutMs, isCurrent);
    if (result.ok || result.reason !== "mail_not_running") return result;
  }
  return result;
}
