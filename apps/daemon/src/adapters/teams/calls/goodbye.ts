// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeTimersPromises from "node:timers/promises";

import { isTeamsApiError } from "../teamsHttp.ts";

const FIRST_PAUSE_MS = 1000;
const LONGEST_PAUSE_MS = 30_000;
/** Teams itself takes out who has said nothing for this long. */
const GIVE_UP_AFTER_MS = 45 * 60_000;
/** Teams did hear these, but wants a new sign-in, or some patience. */
const TRY_AGAIN_STATUSES = new Set([401, 408, 429]);

/** Whether Teams answered that there is nothing to leave any more. */
function isRefused(error: unknown): boolean {
  if (!isTeamsApiError(error) || TRY_AGAIN_STATUSES.has(error.status)) return false;
  return error.status >= 400 && error.status < 500;
}

async function isSettled(sayGoodbye: () => Promise<unknown>): Promise<boolean> {
  return sayGoodbye().then(() => true, isRefused);
}

async function keepTrying(sayGoodbye: () => Promise<unknown>): Promise<void> {
  const giveUpAtMs = Date.now() + GIVE_UP_AFTER_MS;
  let pauseMs = FIRST_PAUSE_MS;
  while (Date.now() < giveUpAtMs) {
    await NodeTimersPromises.setTimeout(pauseMs, undefined, { ref: false });
    if (await isSettled(sayGoodbye)) return;
    pauseMs = Math.min(pauseMs * 2, LONGEST_PAUSE_MS);
  }
}

/**
 * Says goodbye until Teams hears it, because someone whose network fell away otherwise stays in the
 * meeting. Only the first try is waited for.
 */
export async function insistOnGoodbye(sayGoodbye: () => Promise<unknown>): Promise<void> {
  if (!(await isSettled(sayGoodbye))) void keepTrying(sayGoodbye);
}
