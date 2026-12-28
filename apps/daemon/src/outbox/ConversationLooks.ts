import { isChatContainerActive } from "../adapters/chatContainerStore.ts";
import {
  hasChatAccountAnswered,
  isChatAccountPaused,
  noteChatProblem,
} from "../adapters/chatReach.ts";
import { findUsableConversation, readChatAgain } from "../adapters/chatReading.ts";
import { isTeamsSignInComing } from "../adapters/teams/teamsSignInRenewal.ts";
import { parseJsonSafe, sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import {
  IS_STILL_CHECKED_SQL,
  listNotLookedAt,
  releaseOrHold,
  type WaitedRow,
} from "./answeredMeanwhile.ts";
import { holdUnansweredMail, type MailAnswer } from "./waitingMail.ts";
import { LOOKING_FOR_ANSWERS } from "./waitReasons.ts";

/** How long a conversation may fail to be read, while its account answers, before that is said. */
const LOOK_LIMIT_MS = 180_000;

const LOST_SIGN_IN = new Set(["reconnect_required", "permission_required"]);

type Look = "read" | "refused" | "later" | "paused";

interface ConversationLooksOptions {
  readonly store: StoreDb;
  readonly isOffline: () => boolean;
  readonly checkMail: MailAnswer;
  /** Whether Mail had the time to fetch what came in, and that was read. */
  readonly isMailCaughtUp: () => boolean;
  readonly onChanged: () => void;
}

/** A chat, or a thread in it. */
interface ChatPlace {
  readonly channelId: string;
  readonly thread: string | undefined;
}

/** The thread that a message is in. A reply in a direct message is answered outside of it. */
function findThreadOf(store: StoreDb, messageId: unknown): string | undefined {
  if (typeof messageId !== "string") return undefined;
  const message = sqlGet<{ readonly parentId: string | null }>(
    store.db,
    `SELECT parent_item_id AS parentId FROM items WHERE id = ?`,
    messageId,
  );
  return message?.parentId ?? undefined;
}

/** Whether a message to this account is refused anyway, with a reason that says more. */
function isRefusedAnyway(store: StoreDb, accountId: string): boolean {
  const account = sqlGet<{ readonly enabled: number; readonly freshness: string }>(
    store.db,
    `SELECT enabled, freshness FROM accounts WHERE id = ?`,
    accountId,
  );
  return account?.enabled !== 1 || LOST_SIGN_IN.has(account.freshness);
}

/**
 * Reads a conversation again and returns from when on everything in it is known now. That is never
 * when it cannot be read, and nothing is returned when that has to be tried again.
 */
async function readConversation(
  store: StoreDb,
  accountId: string,
  { channelId, thread }: ChatPlace,
): Promise<number | undefined> {
  if (findUsableConversation(channelId, store) === undefined) {
    const isMissing = hasChatAccountAnswered(accountId) && !isChatAccountPaused(accountId);
    return isMissing ? Infinity : undefined;
  }
  try {
    return (await readChatAgain(store, channelId, thread)).completeFromMs;
  } catch (err) {
    return noteChatProblem(accountId, err) === "refused" ? Infinity : undefined;
  }
}

/** Has a reply say that it is being checked, so that losing the connection shows on it. */
function sayLooking(store: StoreDb, row: WaitedRow): void {
  const said = store.db
    .prepare(
      `UPDATE outbox SET provider_ref = ? WHERE ${IS_STILL_CHECKED_SQL} AND provider_ref IS NOT ?`,
    )
    .run(LOOKING_FOR_ANSWERS, row.id, row.updated_at, LOOKING_FOR_ANSWERS);
  if (said.changes > 0) store.bumpRevision();
}

/**
 * Looks at the conversation of each reply that waited for a connection before it goes out. That
 * happens beside the sending and for each account by itself, so a slow one holds up nothing else.
 */
export class ConversationLooks {
  private readonly options: ConversationLooksOptions;
  private readonly busyAccounts = new Set<string>();
  /** Replies whose conversation cannot be read, and since when. Losing the connection starts over. */
  private readonly failing = new Map<
    string,
    { readonly updatedAt: number; readonly sinceMs: number }
  >();
  private isStopped = false;

  constructor(options: ConversationLooksOptions) {
    this.options = options;
  }

  start(): void {
    const { store } = this.options;
    if (!store.allowSend || !this.canGoOn()) return;
    const rows = listNotLookedAt(store);
    this.forgetOthers(new Set(rows.map((row) => row.id)));
    for (const accountId of new Set(rows.map((row) => row.account_id))) {
      if (this.busyAccounts.has(accountId)) continue;
      this.busyAccounts.add(accountId);
      void this.lookAtAccount(accountId)
        .catch(() => undefined)
        .finally(() => this.busyAccounts.delete(accountId));
    }
  }

  stop(): void {
    this.isStopped = true;
  }

  /** Forgets how long a reply could not be checked once it went out, is held or was taken back. */
  private forgetOthers(waitingIds: ReadonlySet<string>): void {
    for (const id of this.failing.keys()) if (!waitingIds.has(id)) this.failing.delete(id);
  }

  private canGoOn(): boolean {
    return !this.isStopped && !this.options.isOffline();
  }

  private async lookAtAccount(accountId: string): Promise<void> {
    const { store, onChanged } = this.options;
    const isMail = accountId.startsWith("mail:");
    const reads = new Map<string, number | undefined>();
    for (const row of listNotLookedAt(store).filter((entry) => entry.account_id === accountId)) {
      const before = store.revision;
      const look = isMail ? this.lookAtMail(row) : await this.lookAtChat(row, reads);
      if (!this.canGoOn()) break;
      if (look === "paused") {
        this.failing.delete(row.id);
        continue;
      }
      if (look !== "later" || this.hasFailedTooLong(row)) {
        releaseOrHold(store, row, look === "read");
      }
      if (store.revision !== before) onChanged();
      if (!isMail && look === "later" && !hasChatAccountAnswered(accountId)) break;
    }
  }

  private async lookAtChat(row: WaitedRow, reads: Map<string, number | undefined>): Promise<Look> {
    const { store } = this.options;
    const { channelId, parentId, answeredItemId } = parseJsonSafe<Record<string, unknown>>(
      row.payload_json,
      {},
    );
    const thread = typeof parentId === "string" ? parentId : undefined;
    if (thread?.startsWith("msg-local-") === true) return "read";
    const place = { channelId: String(channelId), thread };
    const answeredThread = findThreadOf(store, answeredItemId);
    const isElsewhere = answeredThread !== undefined && answeredThread !== thread;
    const places = isElsewhere ? [place, { ...place, thread: answeredThread }] : [place];
    if (!isChatContainerActive(store, row.account_id, place.channelId)) {
      return isRefusedAnyway(store, row.account_id) ? "read" : "paused";
    }
    sayLooking(store, row);
    const completeFromMs = await this.readPlaces(row.account_id, places, reads);
    if (!this.canGoOn()) return "later";
    if (completeFromMs !== undefined && completeFromMs <= row.created_at) return "read";
    return this.judgeGap(row, completeFromMs);
  }

  /** Decides on a message of which the conversation could not be read back far enough. */
  private judgeGap(row: WaitedRow, completeFromMs: number | undefined): Look {
    if (isTeamsSignInComing(row.account_id)) return "later";
    if (isRefusedAnyway(this.options.store, row.account_id)) return "read";
    return completeFromMs === undefined ? "later" : "refused";
  }

  /** Reads each place that was not read yet, and returns from when on all of them are known. */
  private async readPlaces(
    accountId: string,
    places: ReadonlyArray<ChatPlace>,
    reads: Map<string, number | undefined>,
  ): Promise<number | undefined> {
    for (const place of places) {
      const key = JSON.stringify(place);
      if (reads.has(key)) continue;
      reads.set(key, await readConversation(this.options.store, accountId, place));
    }
    const known = places
      .map((place) => reads.get(JSON.stringify(place)))
      .filter((fromMs) => fromMs !== undefined);
    return known.length < places.length ? undefined : Math.max(...known);
  }

  private lookAtMail(row: WaitedRow): Look {
    const { store, checkMail, isMailCaughtUp } = this.options;
    if (isRefusedAnyway(store, row.account_id)) return "read";
    if (holdUnansweredMail(store, row.id, checkMail)) return "later";
    if (isMailCaughtUp()) return "read";
    sayLooking(store, row);
    return "later";
  }

  /**
   * An account that does not answer at all, that asked to be left alone, or whose sign-in is being
   * renewed, is waited for, as nothing can be sent there either.
   */
  private hasFailedTooLong(row: WaitedRow): boolean {
    const { id, account_id: accountId, updated_at: updatedAt } = row;
    const isAnswering = accountId.startsWith("mail:")
      ? this.options.checkMail() === "answered"
      : hasChatAccountAnswered(accountId) &&
        !isChatAccountPaused(accountId) &&
        !isTeamsSignInComing(accountId);
    const known = this.failing.get(id);
    if (!isAnswering || known?.updatedAt !== updatedAt) {
      this.failing.set(id, { updatedAt, sinceMs: performance.now() });
      return false;
    }
    return performance.now() - known.sinceMs > LOOK_LIMIT_MS;
  }
}
