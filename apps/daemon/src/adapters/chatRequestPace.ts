const MINUTE_MS = 60_000;
const MAX_CHANGED_PER_PASS = 8;
/** Leaves room for the one that later passes always read, and for those without news. */
const MAX_CHANGED_PER_MINUTE = 24;
/** A little less than the time between two passes, so that each pass is a full one. */
const FULL_PASS_EVERY_MS = 14_000;

const downloadedAtMs = new Map<string, ReadonlyArray<number>>();
const fullPassAtMs = new Map<string, number>();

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
function countAllowedDownloads(accountId: string): number {
  const left = MAX_CHANGED_PER_MINUTE - listLastMinute(accountId).length;
  return Math.max(1, Math.min(MAX_CHANGED_PER_PASS, left));
}

interface PassPlan {
  readonly maxChanged: number;
  /** Whether it also reads names and what has no news, which quick passes in between leave out. */
  readonly isFullPass: boolean;
  /** Counts a download of a conversation with news towards those of this minute. */
  readonly onDownload: () => void;
  /** Lets the next full pass wait its time. One that broke off does not count. */
  readonly noteDone: () => void;
}

/** Says how much one pass may read of an account, which is all of it without a limit. */
export function planPass(accountId: string, isLimited: boolean): PassPlan {
  if (!isLimited) {
    const doNothing = () => undefined;
    return {
      maxChanged: Infinity,
      isFullPass: true,
      onDownload: doNothing,
      noteDone: doNothing,
    };
  }
  const startedAtMs = readSteadyMs();
  const isFullPass = startedAtMs - (fullPassAtMs.get(accountId) ?? -Infinity) >= FULL_PASS_EVERY_MS;
  return {
    maxChanged: countAllowedDownloads(accountId),
    isFullPass,
    onDownload: () => {
      downloadedAtMs.set(accountId, [...listLastMinute(accountId), readSteadyMs()]);
    },
    noteDone: () => {
      if (isFullPass) fullPassAtMs.set(accountId, startedAtMs);
    },
  };
}
