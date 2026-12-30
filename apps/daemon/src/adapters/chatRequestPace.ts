import type { ChatListing } from "./chatDriver.ts";
import { forgetSettledPasses, hasLineNamedChat } from "./chatLines.ts";

const MINUTE_MS = 60_000;
const MAX_CHANGED_PER_PASS = 8;
/** Leaves room for the one that later passes always read, and for those without news. */
const MAX_CHANGED_PER_MINUTE = 24;
/** A little less than the time between two passes, so that each pass is a full one. */
const FULL_PASS_EVERY_MS = 14_000;

/** How long a pass goes on with what has no news. News waits meanwhile, so not long. */
const RECHECK_MS = 4000;
const UNLIMITED_RECHECK_MS = 10_000;

const downloadedAtMs = new Map<string, ReadonlyArray<number>>();
const fullPassAtMs = new Map<string, number>();
/** What an account said when all its news was read. */
const readNewsKeys = new Map<string, string | undefined>();

/** Goes on evenly when the clock of the Mac is set. */
const readSteadyMs = () => performance.now();

function listLastMinute(accountId: string): ReadonlyArray<number> {
  const sinceMs = readSteadyMs() - MINUTE_MS;
  return (downloadedAtMs.get(accountId) ?? []).filter((atMs) => atMs > sinceMs);
}

/**
 * How many conversations with news a pass may download. Slack allows about 50 requests a minute,
 * however often it is asked what is new. The newest one always gets its turn.
 */
export function countAllowedDownloads(accountId: string): number {
  const left = MAX_CHANGED_PER_MINUTE - listLastMinute(accountId).length;
  return Math.max(1, Math.min(MAX_CHANGED_PER_PASS, left));
}

/** Counts a download of a conversation towards those of this minute. */
export function noteDownload(accountId: string): void {
  downloadedAtMs.set(accountId, [...listLastMinute(accountId), readSteadyMs()]);
}

let requiredFullPasses = 0;

/** Has the next pass read everything, also what was read before. */
export function requireFullPass(): void {
  requiredFullPasses += 1;
  fullPassAtMs.clear();
  forgetSettledPasses();
}

interface PassPlan {
  readonly maxChanged: number;
  readonly recheckMs: number;
  /** Whether it also reads what has no news and names in messages, which quick ones leave out. */
  readonly isFullPass: boolean;
  /** Whether a quick pass can stop here, as all there is was read before. */
  readonly hasNoNews: boolean;
  /** Counts a download of a conversation with news towards those of this minute. */
  readonly onDownload: () => void;
  /**
   * Remembers how the pass went, so that the next full one waits its time and a quick one can stop
   * early. One that broke off, or began before a full one was required, does not count.
   */
  readonly finish: <Result extends { readonly isComplete?: boolean | undefined }>(
    result: Result,
  ) => Result;
}

/** Says how much one pass may read of an account, which is all of it without a limit. */
export function planPass(
  accountId: string,
  isLimited: boolean,
  { newsKey, conversations }: Pick<ChatListing, "newsKey" | "conversations">,
): PassPlan {
  if (!isLimited) {
    return {
      maxChanged: Infinity,
      recheckMs: UNLIMITED_RECHECK_MS,
      isFullPass: true,
      hasNoNews: false,
      onDownload: () => undefined,
      finish: (result) => result,
    };
  }
  const startedAtMs = readSteadyMs();
  const requiredBefore = requiredFullPasses;
  const isFullPass = startedAtMs - (fullPassAtMs.get(accountId) ?? -Infinity) >= FULL_PASS_EVERY_MS;
  return {
    maxChanged: countAllowedDownloads(accountId),
    recheckMs: RECHECK_MS,
    isFullPass,
    hasNoNews:
      !isFullPass &&
      newsKey !== undefined &&
      readNewsKeys.get(accountId) === newsKey &&
      !conversations.some(({ container }) => hasLineNamedChat(accountId, container.externalId)),
    onDownload: () => noteDownload(accountId),
    finish: (result) => {
      if (requiredFullPasses !== requiredBefore) return result;
      readNewsKeys.set(accountId, result.isComplete === true ? newsKey : undefined);
      if (isFullPass) fullPassAtMs.set(accountId, startedAtMs);
      return result;
    },
  };
}
