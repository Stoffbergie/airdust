// @effect-diagnostics globalDate:off
import type { StoreDb } from "../../../store/StoreDb.ts";
import { noteFirstReadCount } from "../../firstRun/store/firstReadCounts.ts";
import type { readAccountChatMetas } from "../list/chatContainerMeta.ts";
import type { ChatListing, ListedChatConversation } from "./chatDriver.ts";
import { hasNewsLeft, knowsNews } from "./chatPassPlan.ts";
import type { ChatProblemKind } from "./chatProblem.ts";

/** What one pass over a tenant or workspace did. */
export interface ChatAccountSyncResult {
  readonly changed: boolean;
  readonly problem?: ChatProblemKind | undefined;
  /** Whether nothing new was left for the next pass. */
  readonly isComplete?: boolean | undefined;
  /** Whether all the provider told of was read, even if it cannot tell everything. */
  readonly isAllItTells?: boolean | undefined;
  /** Whether that is all of the account, and the provider did not refuse to list a part. */
  readonly isWhole?: boolean | undefined;
  /** Whether it also looked at what had no news. */
  readonly isFullPass?: boolean | undefined;
}

/** What happened in a pass until now. */
export interface ChatPassProgress {
  changed: boolean;
  tried: number;
  failed: number;
}

/** An account counts as unreachable once nothing in a pass could be read. */
function describeFailures({ failed, tried }: ChatPassProgress): ChatProblemKind | undefined {
  return failed > 0 && failed === tried ? "unreachable" : undefined;
}

/** Says how a pass went. Without any word of activity it cannot tell whether something was left. */
export function describePass(
  store: StoreDb,
  metas: ReturnType<typeof readAccountChatMetas>,
  listing: ChatListing,
  progress: ChatPassProgress,
): ChatAccountSyncResult {
  const { conversations, isCut = false, isPartRefused = false } = listing;
  const isAllItTells = !isCut && progress.failed === 0 && !hasNewsLeft(store, metas, conversations);
  const isComplete = isAllItTells && knowsNews(store, listing);
  const problem = describeFailures(progress);
  const isWhole = isComplete && !isPartRefused;
  return { changed: progress.changed, problem, isComplete, isAllItTells, isWhole };
}

/**
 * Counts the conversations that a pass has read, for a window that waits for the first ones. That
 * read is over once all of them were read or its time is up.
 */
export function startReadCount(
  accountId: string,
  pass: {
    readonly changed: ReadonlyArray<ListedChatConversation>;
    /** How many there are, also of those left for a later pass. */
    readonly changedCount: number;
    readonly stopAtMs: number;
  },
): () => void {
  const { changed, changedCount: total, stopAtMs } = pass;
  const startedAtMs = Date.now();
  let done = 0;
  noteFirstReadCount(accountId, { done, total, share: 0 });
  return () => {
    done += 1;
    const timeShare = (Date.now() - startedAtMs) / (stopAtMs - startedAtMs);
    const share = Math.min(1, Math.max(done / changed.length, timeShare));
    noteFirstReadCount(accountId, { done, total, share });
  };
}
