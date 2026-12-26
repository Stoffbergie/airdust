import { classifyChatProblem } from "../adapters/chatProblem.ts";
import { hasChatAccountAnswered, isChatAccountPaused } from "../adapters/chatReach.ts";
import { findUsableConversation, readChatAgain } from "../adapters/chatReading.ts";
import { parseJsonSafe, sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { listNotLookedAt, releaseOrHold, type WaitedRow } from "./answeredMeanwhile.ts";
import { holdUnansweredMail, type MailAnswer } from "./waitingMail.ts";
import { LOOKING_FOR_ANSWERS } from "./waitReasons.ts";

/** How long a conversation may fail to be read, while its account answers, before that is said. */
const LOOK_LIMIT_MS = 180_000;

const LOST_SIGN_IN = new Set(["reconnect_required", "permission_required"]);

type Look = "read" | "refused" | "later";

interface ConversationLooksOptions {
  readonly store: StoreDb;
  readonly isOffline: () => boolean;
  readonly checkMail: MailAnswer;
  /** Whether Mail had the time to fetch what came in, and that was read. */
  readonly isMailCaughtUp: () => boolean;
  readonly onChanged: () => void;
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

async function readConversation(
  store: StoreDb,
  row: WaitedRow,
  { channelId, thread }: { readonly channelId: string; readonly thread: string | undefined },
): Promise<Look> {
  if (findUsableConversation(channelId) === undefined) {
    const isMissing =
      hasChatAccountAnswered(row.account_id) && !isChatAccountPaused(row.account_id);
    return isMissing ? "refused" : "later";
  }
  try {
    const { completeFromMs } = await readChatAgain(store, channelId, thread);
    return completeFromMs <= row.created_at ? "read" : "refused";
  } catch (err) {
    return classifyChatProblem(err) === "refused" ? "refused" : "later";
  }
}

/** Has a reply say that it is being checked, so that losing the connection shows on it. */
function sayLooking(store: StoreDb, row: WaitedRow): void {
  const said = store.db
    .prepare(`UPDATE outbox SET provider_ref = ?1 WHERE id = ?2 AND provider_ref IS NOT ?1`)
    .run(LOOKING_FOR_ANSWERS, row.id);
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
    for (const accountId of new Set(listNotLookedAt(store).map((row) => row.account_id))) {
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

  private canGoOn(): boolean {
    return !this.isStopped && !this.options.isOffline();
  }

  private async lookAtAccount(accountId: string): Promise<void> {
    const { store, onChanged } = this.options;
    const isMail = accountId.startsWith("mail:");
    const looks = new Map<string, Look>();
    for (const row of listNotLookedAt(store).filter((entry) => entry.account_id === accountId)) {
      const before = store.revision;
      const look = isMail ? this.lookAtMail(row) : await this.lookAtChat(row, looks);
      if (!this.canGoOn()) break;
      if (look !== "later" || this.hasFailedTooLong(row)) {
        this.failing.delete(row.id);
        releaseOrHold(store, row, look === "read");
      }
      if (store.revision !== before) onChanged();
      if (!isMail && look === "later" && !hasChatAccountAnswered(accountId)) break;
    }
  }

  private async lookAtChat(row: WaitedRow, looks: Map<string, Look>): Promise<Look> {
    const { store } = this.options;
    const { channelId, parentId } = parseJsonSafe<Record<string, unknown>>(row.payload_json, {});
    const thread = typeof parentId === "string" ? parentId : undefined;
    if (thread?.startsWith("msg-local-") === true) return "read";
    sayLooking(store, row);
    const place = { channelId: String(channelId), thread };
    const key = JSON.stringify(place);
    const look = looks.get(key) ?? (await readConversation(store, row, place));
    looks.set(key, look);
    if (!this.canGoOn()) return "later";
    return look !== "read" && isRefusedAnyway(store, row.account_id) ? "read" : look;
  }

  private lookAtMail(row: WaitedRow): Look {
    const { store, checkMail, isMailCaughtUp } = this.options;
    if (isRefusedAnyway(store, row.account_id)) return "read";
    if (holdUnansweredMail(store, row.id, checkMail)) return "later";
    if (isMailCaughtUp()) return "read";
    sayLooking(store, row);
    return "later";
  }

  /** An account that does not answer at all is waited for, as nothing can be sent there either. */
  private hasFailedTooLong(row: WaitedRow): boolean {
    const { id, account_id: accountId, updated_at: updatedAt } = row;
    const isAnswering = accountId.startsWith("mail:")
      ? this.options.checkMail() === "answered"
      : hasChatAccountAnswered(accountId);
    const known = this.failing.get(id);
    if (!isAnswering || known?.updatedAt !== updatedAt) {
      this.failing.set(id, { updatedAt, sinceMs: performance.now() });
      return false;
    }
    return performance.now() - known.sinceMs > LOOK_LIMIT_MS;
  }
}
