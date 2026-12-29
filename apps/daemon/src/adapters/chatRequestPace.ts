// @effect-diagnostics globalDate:off
const MINUTE_MS = 60_000;
const MAX_CHANGED_PER_PASS = 8;
const MAX_CHANGED_PER_MINUTE = 32;
/** A little less than the time between two passes, so that each pass is a full one. */
const FULL_PASS_EVERY_MS = 14_000;

const downloadedAtMs = new Map<string, ReadonlyArray<number>>();
const fullPassAtMs = new Map<string, number>();

function listLastMinute(accountId: string): ReadonlyArray<number> {
  const sinceMs = Date.now() - MINUTE_MS;
  return (downloadedAtMs.get(accountId) ?? []).filter((atMs) => atMs > sinceMs);
}

/**
 * How many conversations with news a pass may download. Slack allows about 50 requests a minute,
 * however often it is asked what is new. The newest one always gets its turn.
 */
function countAllowedDownloads(accountId: string): number {
  const left = MAX_CHANGED_PER_MINUTE - listLastMinute(accountId).length;
  return Math.max(1, Math.min(MAX_CHANGED_PER_PASS, left));
}

/** Counts these downloads towards those of this minute. */
export function noteDownloads(accountId: string, count: number): void {
  const added = Array.from({ length: count }, () => Date.now());
  downloadedAtMs.set(accountId, [...listLastMinute(accountId), ...added]);
}

/** Whether a pass also reads what has no news, which the quick ones in between leave out. */
function takeFullPass(accountId: string): boolean {
  const nowMs = Date.now();
  if (nowMs - (fullPassAtMs.get(accountId) ?? 0) < FULL_PASS_EVERY_MS) return false;
  fullPassAtMs.set(accountId, nowMs);
  return true;
}

/** Says how much one pass may read of an account, which is all of it without a limit. */
export function planPass(
  accountId: string,
  isLimited: boolean,
): { readonly maxChanged: number; readonly isFullPass: boolean } {
  if (!isLimited) return { maxChanged: Infinity, isFullPass: true };
  return { maxChanged: countAllowedDownloads(accountId), isFullPass: takeFullPass(accountId) };
}
