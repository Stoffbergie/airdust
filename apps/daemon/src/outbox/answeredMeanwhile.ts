// @effect-diagnostics globalDate:off
import { classifyChatProblem } from "../adapters/chatProblem.ts";
import { hasChatAccountAnswered, isChatAccountPaused } from "../adapters/chatReach.ts";
import { findUsableConversation, readChatAgain } from "../adapters/chatReading.ts";
import { heldStateSql } from "../store/heldState.ts";
import { queryOwnMailAddresses } from "../store/ownMail.ts";
import { parseJsonSafe, sqlAll, sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { holdUnansweredMail, type MailAnswer, WAITING_FOR_MAIL } from "./waitingMail.ts";
import {
  ANSWERED_MEANWHILE,
  LOOKING_FOR_ANSWERS,
  NOT_LOOKED_AT,
  WAITING_FOR_NETWORK,
} from "./waitReasons.ts";

/** Leaves out what waited for a connection, until its conversation was looked at again. */
export const IS_LOOKED_AT_SQL = `json_extract(payload_json, '$.newestSeenAt') IS NULL`;

const LOST_SIGN_IN = new Set(["reconnect_required", "permission_required"]);

interface WaitedRow {
  readonly id: string;
  readonly account_id: string;
  readonly kind: string;
  readonly payload_json: string;
}

type Payload = Readonly<Record<string, unknown>>;

/** Names the conversation a queued message is for. Its messages go out one after the other. */
export function conversationOf(payload: Payload): string | undefined {
  const { channelId, inboxId } = payload;
  if (typeof channelId === "string") return channelId;
  return typeof inboxId === "string" ? inboxId : undefined;
}

/** A reply from a mail folder has no inbox row, but knows the conversation it is in. */
function readNewestMail(store: StoreDb, row: WaitedRow, { inboxId, threadId }: Payload): number {
  const own = [...queryOwnMailAddresses(store.db, row.account_id)];
  const newest = sqlGet<{ readonly at: number | null }>(
    store.db,
    `SELECT MAX(created_at) AS at FROM items
     WHERE thread_id = coalesce((SELECT thread_id FROM inbox_items WHERE id = ?), ?)
       AND lower(sender_email) NOT IN (SELECT value FROM json_each(?))`,
    String(inboxId),
    typeof threadId === "string" ? threadId : null,
    JSON.stringify(own),
  );
  return newest?.at ?? 0;
}

/** Everybody writes in a channel all the time, so there only an answer in a thread counts. */
function readNewestChat(store: StoreDb, { channelId, parentId }: Payload): number | undefined {
  const fromOthers = `(flags_mask & 8) = 0 AND id NOT LIKE 'msg-local-%'`;
  if (typeof parentId === "string") {
    return (
      sqlGet<{ readonly at: number | null }>(
        store.db,
        `SELECT MAX(created_at) AS at FROM items WHERE parent_item_id = ? AND ${fromOthers}`,
        parentId,
      )?.at ?? 0
    );
  }
  return sqlGet<{ readonly at: number }>(
    store.db,
    `SELECT coalesce((SELECT MAX(created_at) FROM items
       WHERE container_id = c.id AND ${fromOthers}), 0) AS at
     FROM containers c WHERE c.id = ? AND c.kind <> 'channel'`,
    String(channelId),
  )?.at;
}

/** When somebody else last wrote in the conversation of a reply, or nothing if it is not one. */
function readNewestFromOthers(store: StoreDb, row: WaitedRow): number | undefined {
  const payload = parseJsonSafe<Payload>(row.payload_json, {});
  if (row.kind === "mail_reply") return readNewestMail(store, row, payload);
  const isChat = row.kind === "chat_message" || row.kind === "chat_thread_reply";
  return isChat ? readNewestChat(store, payload) : undefined;
}

/** Remembers how far each waiting reply was a reply to, to notice what is written after it. */
export function rememberWhatIsAnswered(store: StoreDb): void {
  const rows = sqlAll<WaitedRow>(
    store.db,
    `SELECT id, account_id, kind, payload_json FROM outbox
     WHERE state = 'pending_undo' AND ${IS_LOOKED_AT_SQL}`,
  );
  const remember = store.db.prepare(
    `UPDATE outbox SET payload_json = json_set(payload_json, '$.newestSeenAt', ?) WHERE id = ?`,
  );
  for (const row of rows) {
    const newestSeenAt = readNewestFromOthers(store, row);
    if (newestSeenAt !== undefined) remember.run(newestSeenAt, row.id);
  }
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

type Look = "read" | "refused" | "later";

async function readAgain(store: StoreDb, row: WaitedRow, payload: Payload): Promise<Look> {
  const { parentId } = payload;
  const thread = typeof parentId === "string" ? parentId : undefined;
  if (thread?.startsWith("msg-local-") === true) return "read";
  const channelId = String(payload["channelId"]);
  if (findUsableConversation(channelId) === undefined) {
    if (isRefusedAnyway(store, row.account_id)) return "read";
    const isMissing =
      hasChatAccountAnswered(row.account_id) && !isChatAccountPaused(row.account_id);
    return isMissing ? "refused" : "later";
  }
  try {
    const { completeFromMs } = await readChatAgain(store, channelId, thread);
    return Number.isFinite(completeFromMs) ? "read" : "refused";
  } catch (err) {
    return classifyChatProblem(err) === "refused" ? "refused" : "later";
  }
}

/** What has to be known about Mail before a reply that waited can go out with it. */
export interface MailLook {
  readonly checkMail?: MailAnswer | undefined;
  /** Whether Mail had the time to fetch what came in, and that was read. */
  readonly isMailCaughtUp?: (() => boolean) | undefined;
}

function lookAtMail(store: StoreDb, row: WaitedRow, options: MailLook): Look {
  if (isRefusedAnyway(store, row.account_id)) return "read";
  if (holdUnansweredMail(store, row.id, options.checkMail)) return "later";
  if (options.isMailCaughtUp?.() !== false) return "read";
  const said = store.db
    .prepare(`UPDATE outbox SET provider_ref = ? WHERE id = ? AND provider_ref = ?`)
    .run(LOOKING_FOR_ANSWERS, row.id, WAITING_FOR_MAIL);
  if (said.changes > 0) store.bumpRevision();
  return "later";
}

/** A conversation that had messages and has none any more was not found again. */
function findReasonToHold(store: StoreDb, row: WaitedRow, look: Look): string | undefined {
  if (look === "refused") return NOT_LOOKED_AT;
  const { newestSeenAt = 0 } = parseJsonSafe<{ readonly newestSeenAt?: number }>(
    row.payload_json,
    {},
  );
  const newest = readNewestFromOthers(store, row) ?? 0;
  if (newest > newestSeenAt) return ANSWERED_MEANWHILE;
  return newest === 0 && newestSeenAt > 0 ? NOT_LOOKED_AT : undefined;
}

function releaseOrHold(store: StoreDb, row: WaitedRow, look: Look): void {
  const reason = findReasonToHold(store, row, look);
  const state = reason === undefined ? "state" : heldStateSql("staged_no_send");
  store.db
    .prepare(
      `UPDATE outbox SET state = ${state}, provider_ref = ?, updated_at = ?,
         payload_json = json_remove(payload_json, '$.newestSeenAt')
       WHERE id = ? AND state = 'pending_undo'`,
    )
    .run(reason ?? WAITING_FOR_NETWORK, Date.now(), row.id);
  store.bumpRevision();
}

/**
 * Looks at the conversation of each reply that waited for a connection before it goes out, and
 * holds the reply when somebody wrote there in the meantime or when nobody can tell. Returns the
 * conversations that could not be looked at yet.
 */
export async function lookAtConversationsAgain(
  store: StoreDb,
  options: MailLook,
): Promise<ReadonlySet<string>> {
  const rows = sqlAll<WaitedRow>(
    store.db,
    `SELECT id, account_id, kind, payload_json FROM outbox
     WHERE state = 'pending_undo' AND NOT ${IS_LOOKED_AT_SQL} ORDER BY created_at, rowid`,
  );
  const looks = new Map<string, Look>();
  const unread = new Set<string>();
  for (const row of rows) {
    const payload = parseJsonSafe<Payload>(row.payload_json, {});
    const conversation = conversationOf(payload) ?? "";
    const place = `${conversation} ${String(payload["parentId"])}`;
    const look =
      looks.get(place) ??
      (row.kind === "mail_reply"
        ? lookAtMail(store, row, options)
        : await readAgain(store, row, payload));
    if (row.kind !== "mail_reply") looks.set(place, look);
    if (look === "later") unread.add(conversation);
    else releaseOrHold(store, row, look);
  }
  return unread;
}
