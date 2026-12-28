// @effect-diagnostics globalDate:off
import { isOfEarlierIndex } from "../adapters/mail/mailIndexGeneration.ts";
import { heldStateSql } from "../store/heldState.ts";
import { queryOwnMailAddresses } from "../store/ownMail.ts";
import { parseJsonSafe, sqlAll, sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { isNotAgentsYetSql } from "./sendGrace.ts";
import {
  ANSWERED_MEANWHILE,
  LOOKING_FOR_ANSWERS,
  NOT_LOOKED_AT,
  WAITING_FOR_NETWORK,
} from "./waitReasons.ts";

/** Leaves out what waited for a connection, until its conversation was looked at again. */
export const IS_LOOKED_AT_SQL = `json_extract(payload_json, '$.newestSeenAt') IS NULL`;

/** Finds a reply by its id and when it last changed, if it still waits to be looked at. */
export const IS_STILL_CHECKED_SQL = `id = ? AND updated_at = ? AND state = 'pending_undo'
  AND NOT ${IS_LOOKED_AT_SQL}`;

/** Where a message stands in the outbox. Two of the same moment go in the order they were added. */
export interface OutboxPlace {
  readonly created_at: number;
  readonly rowid: number;
}

export interface WaitedRow extends OutboxPlace {
  readonly id: string;
  readonly account_id: string;
  readonly kind: string;
  readonly payload_json: string;
  readonly updated_at: number;
}

const WAITED_COLUMNS_SQL = `rowid, id, account_id, kind, payload_json, created_at, updated_at`;

type Payload = Readonly<Record<string, unknown>>;

/**
 * Names the conversation a queued message is for. Its messages go out one after the other. A thread
 * is one of its own, but only once the message it hangs under went out. A reply from a mail folder
 * has no inbox row, but knows the conversation it is in. A draft has a row of its own, outside the
 * conversation it answers.
 */
function conversationOf(
  store: StoreDb,
  { channelId, parentId, inboxId, threadId, draftId }: Payload,
): string {
  if (typeof channelId === "string") {
    const isThread = typeof parentId === "string" && !parentId.startsWith("msg-local-");
    return isThread ? `${channelId} ${parentId}` : channelId;
  }
  if (typeof draftId === "string" && typeof threadId === "string") return threadId;
  if (typeof inboxId !== "string") return "";
  const thread = sqlGet<{ readonly thread_id: string }>(
    store.db,
    `SELECT thread_id FROM inbox_items WHERE id = ?`,
    inboxId,
  );
  return thread?.thread_id ?? (typeof threadId === "string" ? threadId : inboxId);
}

/** Whether a mail answers another one. An approved draft can also be a new mail. */
function isMailReply(kind: string, payload: Payload): boolean {
  const isMailDraft = kind === "agent_draft_approve" && payload["kind"] === "mail";
  return kind === "mail_reply" || (isMailDraft && typeof payload["references"] === "string");
}

function readNewestMail(store: StoreDb, row: WaitedRow, payload: Payload): number {
  const own = [...queryOwnMailAddresses(store.db, row.account_id)];
  const newest = sqlGet<{ readonly at: number | null }>(
    store.db,
    `SELECT MAX(created_at) AS at FROM items
     WHERE thread_id = ? AND lower(sender_email) NOT IN (SELECT value FROM json_each(?))`,
    conversationOf(store, payload),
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
  if (isMailReply(row.kind, payload)) return readNewestMail(store, row, payload);
  if (payload["meetingAsk"] !== undefined) return undefined;
  const isChatDraft = row.kind === "agent_draft_approve" && payload["kind"] === "chat";
  const isChat = row.kind === "chat_message" || row.kind === "chat_thread_reply" || isChatDraft;
  return isChat ? readNewestChat(store, payload) : undefined;
}

/**
 * Remembers how far each waiting reply was a reply to, to notice what is written after it. Can be
 * limited to one of them or to one account. What the person chose to send anyway is left alone.
 */
export function rememberWhatIsAnswered(
  store: StoreDb,
  { outboxId, accountId }: { readonly outboxId?: string; readonly accountId?: string } = {},
): void {
  const rows = sqlAll<WaitedRow>(
    store.db,
    `SELECT ${WAITED_COLUMNS_SQL} FROM outbox
     WHERE state = 'pending_undo' AND ${IS_LOOKED_AT_SQL} AND id = coalesce(?, id)
       AND account_id = coalesce(?, account_id)
       AND json_extract(payload_json, '$.sendAnyway') IS NULL`,
    outboxId ?? null,
    accountId ?? null,
  );
  const remember = store.db.prepare(
    `UPDATE outbox SET payload_json = json_set(payload_json, '$.newestSeenAt', ?) WHERE id = ?`,
  );
  for (const row of rows) {
    const newestSeenAt = readNewestFromOthers(store, row);
    if (newestSeenAt !== undefined) remember.run(newestSeenAt, row.id);
  }
}

/**
 * Lists the replies whose conversation has to be looked at before they go out, oldest first. One of
 * a connection is looked at when its time to be stopped is over, as people write until then.
 */
export function listNotLookedAt(store: StoreDb): Array<WaitedRow> {
  return sqlAll<WaitedRow>(
    store.db,
    `SELECT ${WAITED_COLUMNS_SQL} FROM outbox
     WHERE state = 'pending_undo' AND NOT ${IS_LOOKED_AT_SQL} AND ${isNotAgentsYetSql(Date.now())}
     ORDER BY created_at, rowid`,
  );
}

/** The first reply of each conversation that has to be looked at before it goes out. */
export function listWaitingConversations(store: StoreDb): ReadonlyMap<string, OutboxPlace> {
  const waiting = new Map<string, OutboxPlace>();
  for (const row of listNotLookedAt(store)) {
    const conversation = conversationOf(store, parseJsonSafe<Payload>(row.payload_json, {}));
    if (!waiting.has(conversation)) waiting.set(conversation, row);
  }
  return waiting;
}

function isBefore(a: OutboxPlace, b: OutboxPlace): boolean {
  return a.created_at < b.created_at || (a.created_at === b.created_at && a.rowid < b.rowid);
}

/**
 * Has a message wait with an earlier one of its conversation that was not looked at yet, unless the
 * person chose to send it. Returns whether it waits.
 */
export function waitWithConversation(
  store: StoreDb,
  row: OutboxPlace & { readonly id: string; readonly payload: Payload },
  waiting: ReadonlyMap<string, OutboxPlace>,
): boolean {
  const first = waiting.get(conversationOf(store, row.payload));
  if (first === undefined || !isBefore(first, row)) return false;
  if (row.payload["sendAnyway"] === 1) return false;
  const said = store.db
    .prepare(
      `UPDATE outbox SET provider_ref = ?1,
         payload_json = json_set(payload_json, '$.hasWaited', 1, '$.waitedAt', ?3)
       WHERE id = ?2 AND provider_ref IS NOT ?1`,
    )
    .run(LOOKING_FOR_ANSWERS, row.id, Date.now());
  if (said.changes > 0) store.bumpRevision();
  rememberWhatIsAnswered(store, { outboxId: row.id });
  return true;
}

/**
 * A conversation that had messages and has none any more was not found again. Neither is one whose
 * number is from before Apple Mail rebuilt its index.
 */
function findReasonToHold(store: StoreDb, row: WaitedRow, isRead: boolean): string | undefined {
  const payload = parseJsonSafe<Payload & { readonly newestSeenAt?: number }>(row.payload_json, {});
  const { newestSeenAt = 0 } = payload;
  const newest = readNewestFromOthers(store, row) ?? 0;
  if (newest > newestSeenAt) return ANSWERED_MEANWHILE;
  const isMissing =
    (newest === 0 && newestSeenAt > 0) || isOfEarlierIndex(store, conversationOf(store, payload));
  return isMissing || !isRead ? NOT_LOOKED_AT : undefined;
}

interface TriggerAnswer {
  readonly sender: string;
  readonly text: string;
  readonly writtenAt: number;
  readonly files: ReadonlyArray<{ readonly name: string; readonly sizeBytes: number }>;
}

const FROM_OTHERS_SQL = `(i.flags_mask & 8) = 0 AND i.id NOT LIKE 'msg-local-%'`;

function readTriggerAnswer(store: StoreDb, row: WaitedRow): TriggerAnswer | undefined {
  const payload = parseJsonSafe<Payload>(row.payload_json, {});
  const hit = isMailReply(row.kind, payload)
    ? sqlGet<{
        readonly id: string;
        readonly sender: string;
        readonly text: string;
        readonly writtenAt: number;
      }>(
        store.db,
        `SELECT i.id, i.sender_name AS sender, i.snippet AS text, i.created_at AS writtenAt
           FROM items i
           WHERE i.thread_id = ?
             AND lower(i.sender_email) NOT IN (SELECT value FROM json_each(?))
           ORDER BY i.created_at DESC LIMIT 1`,
        conversationOf(store, payload),
        JSON.stringify([...queryOwnMailAddresses(store.db, row.account_id)]),
      )
    : sqlGet<{
        readonly id: string;
        readonly sender: string;
        readonly text: string;
        readonly writtenAt: number;
      }>(
        store.db,
        `SELECT i.id, i.sender_name AS sender, i.snippet AS text, i.created_at AS writtenAt
           FROM items i
           WHERE ${typeof payload["parentId"] === "string" ? "i.parent_item_id" : "i.container_id"} = ?
             AND ${FROM_OTHERS_SQL}
           ORDER BY i.created_at DESC LIMIT 1`,
        typeof payload["parentId"] === "string"
          ? payload["parentId"]
          : String(payload["channelId"]),
      );
  if (hit === undefined) return undefined;
  const files = sqlAll<{ readonly name: string; readonly sizeBytes: number }>(
    store.db,
    `SELECT filename AS name, size_bytes AS sizeBytes FROM attachments
     WHERE item_id = ? AND is_inline = 0`,
    hit.id,
  );
  return {
    sender: hit.sender,
    text: hit.text,
    writtenAt: hit.writtenAt,
    files: files.map((file) => ({ ...file })),
  };
}

/**
 * Lets a reply go out after its conversation was read, or holds it when somebody wrote there or
 * when nobody can tell. Changes nothing when the connection was lost during the look or when the
 * person sent, changed or took back the reply, because all of these touch the row.
 */
export function releaseOrHold(store: StoreDb, row: WaitedRow, isRead: boolean): void {
  const reason = findReasonToHold(store, row, isRead);
  const state = reason === undefined ? "state" : heldStateSql("staged_no_send");
  const now = Date.now();
  const trigger = reason === ANSWERED_MEANWHILE ? readTriggerAnswer(store, row) : undefined;
  const payloadUpdate =
    reason === ANSWERED_MEANWHILE
      ? `json_set(json_remove(payload_json, '$.newestSeenAt', '$.backOnlineDismissed'),
           '$.heldAt', ?, '$.heldByAnswer', json(?))`
      : `json_remove(payload_json, '$.newestSeenAt')`;
  const params =
    reason === ANSWERED_MEANWHILE
      ? [reason, now, now, JSON.stringify(trigger ?? null), row.id, row.updated_at]
      : [reason ?? WAITING_FOR_NETWORK, now, row.id, row.updated_at];
  const decided = store.db
    .prepare(
      `UPDATE outbox SET state = ${state}, provider_ref = ?, updated_at = ?,
         payload_json = ${payloadUpdate}
       WHERE ${IS_STILL_CHECKED_SQL}`,
    )
    .run(...params);
  if (decided.changes > 0) store.bumpRevision();
}
