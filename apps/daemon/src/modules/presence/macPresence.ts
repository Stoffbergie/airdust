import { runMacTool } from "../../mac/macTool.ts";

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

/** Whether nobody touched this Mac for a while. Without an answer someone did. */
export async function isMacUntouched(): Promise<boolean> {
  if (process.platform !== "darwin") return false;
  const args = ["-rd1", "-c", "IOHIDSystem", "-k", "HIDIdleTime"];
  const { output } = await runMacTool("/usr/sbin/ioreg", args, TOOL_TIMEOUT_MS);
  const idleMs = Number(IDLE_NANOSECONDS.exec(output)?.[1] ?? 0) / 1_000_000;
  return idleMs >= AWAY_AFTER_MS;
}

/** Whether someone may watch or listen without touching this Mac. Without an answer they do. */
export async function isMacWatchedOrHeard(): Promise<boolean> {
  const { hasWorked, output } = await listWhatKeepsMacAwake();
  return !hasWorked || WATCHES_OR_LISTENS.test(output);
}

/**
 * Whether this Mac is open, also when nobody touches it. A closed one counts when it goes on with
 * another screen. Without an answer it is open.
 */
export async function isMacOpen(): Promise<boolean> {
  if (process.platform !== "darwin") return true;
  const args = ["-r", "-k", "AppleClamshellState", "-d", "1"];
  const { output } = await runMacTool("/usr/sbin/ioreg", args, TOOL_TIMEOUT_MS);
  const isClosed = /"AppleClamshellState" = Yes/.test(output);
  return !isClosed || /"AppleClamshellCausesSleep" = No/.test(output);
}
