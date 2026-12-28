// @effect-diagnostics globalDate:off
import { isTeamsApiError } from "../teamsHttp.ts";
import { keepTrying } from "./keepTrying.ts";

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

/**
 * Says goodbye until Teams hears it, because someone whose network fell away otherwise stays in the
 * meeting. Only the first try is waited for.
 */
export async function insistOnGoodbye(sayGoodbye: () => Promise<unknown>): Promise<void> {
  if (await isSettled(sayGoodbye)) return;
  const giveUpAtMs = Date.now() + GIVE_UP_AFTER_MS;
  void keepTrying(async () => Date.now() > giveUpAtMs || (await isSettled(sayGoodbye)));
}
