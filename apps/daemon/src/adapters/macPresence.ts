import { runMacTool } from "./macTool.ts";

const TOOL_TIMEOUT_MS = 5000;
/** How long nobody touches this Mac before Airdust takes it that nobody is there. */
const AWAY_AFTER_MS = 15 * 60_000;
const IDLE_NANOSECONDS = /"HIDIdleTime" = (\d+)/;
/** Films keep the screen on and calls use sound, and need nobody to touch anything. */
const WATCHES_OR_LISTENS = /PreventUserIdleDisplaySleep\s+1|coreaudiod/;

function listWhatKeepsMacAwake() {
  return runMacTool("/usr/bin/pmset", ["-g", "assertions"], TOOL_TIMEOUT_MS);
}

/** Whether somebody uses this Mac now, which it also is not while it wakes up by itself at night. */
export async function isMacInUse(): Promise<boolean> {
  const { hasWorked, output } = await listWhatKeepsMacAwake();
  if (!hasWorked) throw new Error("macOS did not say whether someone uses it");
  return /^\s*UserIsActive\s+1/m.test(output);
}

/** Whether nobody has been at this Mac for a while. Without an answer someone is. */
export async function isMacLeftAlone(): Promise<boolean> {
  const idleArgs = ["-rd1", "-c", "IOHIDSystem", "-k", "HIDIdleTime"];
  const { output } = await runMacTool("/usr/sbin/ioreg", idleArgs, TOOL_TIMEOUT_MS);
  const idleMs = Number(IDLE_NANOSECONDS.exec(output)?.[1] ?? 0) / 1_000_000;
  if (idleMs < AWAY_AFTER_MS) return false;
  const awake = await listWhatKeepsMacAwake();
  return awake.hasWorked && !WATCHES_OR_LISTENS.test(awake.output);
}
