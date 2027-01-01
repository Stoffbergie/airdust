// @effect-diagnostics nodeBuiltinImport:off
import * as NodeTimersPromises from "node:timers/promises";

const FIRST_PAUSE_MS = 1000;
const LONGEST_PAUSE_MS = 30_000;

/** Tries something again, with growing pauses, until `isSettled` says that it is not needed. */
export async function keepTrying(isSettled: () => Promise<boolean>): Promise<void> {
  let pauseMs = FIRST_PAUSE_MS;
  do {
    await NodeTimersPromises.setTimeout(pauseMs, undefined, { ref: false });
    pauseMs = Math.min(pauseMs * 2, LONGEST_PAUSE_MS);
  } while (!(await isSettled()));
}
