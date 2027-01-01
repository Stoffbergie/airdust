import type { DatabaseSync } from "node:sqlite";

import { sqlAll, sqlGet } from "../../../../store/queryRows.ts";
import { DM_READ_UP_TO_SQL } from "../list/ChatListQuery.ts";
import { DELETED_FLAG, HAS_QUOTED_THREADS_SQL, READ_FLAG } from "../list/shownInChannel.ts";
import type { StoredChatBlock } from "./chatQuotes.ts";
import { decodeMessageBody } from "./storedMessageBody.ts";

const STORED_QUOTES_KEY = "quoted_threads_v1";
const WHATSAPP_THREADS_KEY = "whatsapp_threads_v1";
const DELETED_QUOTES_KEY = "deleted_quotes_v1";
/**
 * How far direct message `c`, with inbox row `n`, was read in Teams, or else is taken as read. A
 * message `i` that was here before older ones were cleaned up goes by how far it was read here.
 */
const PROVIDER_READ_UP_TO_SQL = `IIF(i.created_at >= c.meta_json ->> '$.cleanedFromMs',
  ${DM_READ_UP_TO_SQL},
  COALESCE(c.meta_json ->> '$.providerReadMs', c.meta_json ->> '$.assumedReadMs', 0))`;
/**
 * SQL that is true for a message `i` that was missing when conversation `c` was read past it. Not
 * once Teams says it was read, nor when it was here before older messages were cleaned up.
 */
export const IS_SKIPPED_SQL = `(
  i.created_at < IFNULL(c.meta_json ->> '$.skippedToMs', 0)
  AND i.created_at < IFNULL(c.meta_json ->> '$.cleanedFromMs', i.created_at + 1)
  AND i.created_at > MAX(IFNULL(c.meta_json ->> '$.skippedFromMs', 0),
    IFNULL(c.meta_json ->> '$.providerReadMs', 0)))`;
/** What the notes start with about chats that were stored before quotes said what they repeat. */
export const OLDER_QUOTES_KEY = "teams_older_quotes_v1";

/** Tells whether the threads of a stored conversation are made of quotes. */
export function isThreadedByQuotes(db: DatabaseSync, containerId: string): boolean {
  const sql = `SELECT 1 FROM containers c WHERE c.id = ? AND ${HAS_QUOTED_THREADS_SQL}`;
  return sqlGet(db, sql, containerId) !== undefined;
}

/** Reads the provider's id of the message that a message starts by quoting. */
export function readAnsweredExternalId(
  blocks: ReadonlyArray<StoredChatBlock> | undefined,
): string | undefined {
  const start = blocks?.[0];
  return start?.passedOnFrom === undefined ? start?.quotedExternalId : undefined;
}

interface ThreadReply {
  readonly channelId: string;
  readonly parentId?: string | undefined;
  readonly answersId?: string | undefined;
}

/**
 * Chooses what a reply in a thread made of quotes goes out with, when nothing was picked. That is
 * the newest message of somebody else that is there now, as another can arrive before it is sent,
 * or else the first message.
 */
export function chooseQuote(
  db: DatabaseSync,
  { channelId, parentId, answersId }: ThreadReply,
): string | undefined {
  if (parentId === undefined || answersId !== undefined) return undefined;
  if (!isThreadedByQuotes(db, channelId)) return undefined;
  const newest = sqlGet<{ readonly id: string }>(
    db,
    `SELECT id FROM items
     WHERE parent_item_id = ? AND container_id = ?
       AND (flags_mask & ${String(DELETED_FLAG | 8)}) = 0
     ORDER BY created_at DESC LIMIT 1`,
    parentId,
    channelId,
  );
  return newest?.id ?? parentId;
}

interface MovedReply {
  readonly id: string;
  /** Null when it goes back into the conversation. */
  readonly firstId: string | null;
}

/** SQL that is true for a reply `i` whose quote was taken out in an edit, once it was read. */
const LEAVES_THREAD_SQL = `(i.answers_item_id IS NULL AND i.id NOT LIKE 'msg-local-%'
  AND (i.flags_mask & ${String(DELETED_FLAG)}) = 0 AND (i.flags_mask & ${String(READ_FLAG | 8)}) != 0)`;

/**
 * Finds the replies that are not in the thread of what they answer. What one answers can itself be
 * a reply, so this goes from the oldest on. One that answers nothing stored stays where it is.
 */
function findMovedReplies(db: DatabaseSync, containerId: string): ReadonlyArray<MovedReply> {
  const replies = sqlAll<{
    readonly id: string;
    readonly parentId: string | null;
    readonly answeredId: string | null;
    readonly leavesThread: number;
  }>(
    db,
    `SELECT i.id, i.parent_item_id AS parentId, answered.id AS answeredId,
       ${LEAVES_THREAD_SQL} AS leavesThread
     FROM items i INDEXED BY idx_items_replies JOIN containers c ON c.id = i.container_id
       LEFT JOIN items answered ON answered.id = i.answers_item_id
         AND answered.container_id = c.id AND answered.created_at < i.created_at
     WHERE i.container_id = ? AND ${HAS_QUOTED_THREADS_SQL}
       AND (i.answers_item_id IS NOT NULL OR i.parent_item_id IS NOT NULL)
     ORDER BY i.created_at, i.id`,
    containerId,
  );
  const firstIds = new Map<string, string>();
  return replies.flatMap(
    ({ id, parentId, answeredId, leavesThread }): ReadonlyArray<MovedReply> => {
      if (leavesThread === 1) return [{ id, firstId: null }];
      const aboveId = answeredId ?? parentId;
      if (aboveId === null) return [];
      const firstId = firstIds.get(aboveId) ?? aboveId;
      firstIds.set(id, firstId);
      return firstId === parentId ? [] : [{ id, firstId }];
    },
  );
}

/** Puts replies in a thread. One that was read in the conversation stays read. */
function moveReplies(
  db: DatabaseSync,
  replies: ReadonlyArray<MovedReply>,
  readUpToSql: string,
): void {
  const move = db.prepare(
    `UPDATE items AS i
     SET parent_item_id = ?1, thread_id = IFNULL(?1, c.id),
         kind = IIF(?1 IS NULL, 'chat', 'chat_reply'),
         flags_mask = i.flags_mask | IIF(i.parent_item_id IS NULL
           AND i.created_at <= ${readUpToSql} AND NOT ${IS_SKIPPED_SQL}, ${String(READ_FLAG)}, 0)
     FROM containers c LEFT JOIN inbox_items n ON n.id = 'chat-inbox:' || c.id
     WHERE i.id = ?2 AND c.id = i.container_id`,
  );
  for (const { id, firstId } of replies) move.run(firstId, id);
}

/** Has the inbox row, files and reply counts of a conversation go by the threads it has now. */
function followThreads(db: DatabaseSync, containerId: string): void {
  db.prepare(
    `UPDATE containers AS c
     SET meta_json = json_set(c.meta_json, '$.inboxReadMs',
       MAX(n.arrived_at, IFNULL(c.meta_json ->> '$.inboxReadMs', 0)))
     FROM inbox_items n JOIN items i ON i.id = n.target_id
     WHERE c.id = ? AND n.id = 'chat-inbox:' || c.id AND n.thread_id = c.id
       AND i.parent_item_id IS NOT NULL
       AND (n.unread = 0 OR n.state NOT IN ('open', 'snoozed'))`,
  ).run(containerId);
  db.prepare(
    `UPDATE inbox_items SET thread_id = i.thread_id, rev = rev + 1 FROM items i
     WHERE inbox_items.id = 'chat-inbox:' || ? AND i.id = inbox_items.target_id
       AND inbox_items.thread_id != i.thread_id`,
  ).run(containerId);
  db.prepare(
    `UPDATE attachments SET thread_id = i.thread_id FROM items i
     WHERE i.container_id = ? AND i.id = attachments.item_id
       AND attachments.thread_id != i.thread_id`,
  ).run(containerId);
  const total = `(SELECT count(*) FROM items reply
    WHERE reply.parent_item_id = items.id AND reply.id NOT LIKE 'msg-local-%')`;
  db.prepare(
    `UPDATE items SET reply_count = ${total} WHERE container_id = ? AND reply_count != ${total}`,
  ).run(containerId);
}

/**
 * Makes threads of the quotes in a conversation whose provider has none. One of a message that is
 * not stored stays in the conversation until that message is. Replies count as read up to where the
 * person read the conversation, or only up to where Teams says so.
 */
export function threadQuotedReplies(
  db: DatabaseSync,
  containerId: string,
  countsReadHere = true,
): boolean {
  const moved = findMovedReplies(db, containerId);
  if (moved.length === 0) return false;
  moveReplies(db, moved, countsReadHere ? DM_READ_UP_TO_SQL : PROVIDER_READ_UP_TO_SQL);
  followThreads(db, containerId);
  return true;
}

function hasMigrated(db: DatabaseSync, key: string): boolean {
  const sql = `SELECT 1 FROM sync_cursors WHERE account_id = '_migration' AND container_id = ?`;
  return sqlGet(db, sql, key) !== undefined;
}

function noteMigrated(db: DatabaseSync, key: string): void {
  db.prepare(
    `INSERT INTO sync_cursors(account_id, container_id, cursor_value, updated_at)
     VALUES ('_migration', ?, '1', 0)`,
  ).run(key);
}

/** Notes once which chats an older version stored, so that their quotes can be read again. */
export function noteOlderChats(db: DatabaseSync): void {
  if (hasMigrated(db, OLDER_QUOTES_KEY)) return;
  db.prepare(
    `INSERT OR IGNORE INTO sync_cursors(account_id, container_id, cursor_value, updated_at)
     SELECT '_migration', ?1, '1', 0 UNION ALL
     SELECT c.account_id, ?1 || ':' || c.id, 'waiting', 0 FROM containers c
     WHERE ${HAS_QUOTED_THREADS_SQL}`,
  ).run(OLDER_QUOTES_KEY);
}

/** Makes threads once of the quotes in WhatsApp chats an older version stored. */
export function threadStoredWhatsAppQuotes(db: DatabaseSync): void {
  if (hasMigrated(db, WHATSAPP_THREADS_KEY)) return;
  const chats = sqlAll<{ readonly id: string }>(
    db,
    `SELECT id FROM containers c WHERE c.source = 'whatsapp' AND ${HAS_QUOTED_THREADS_SQL}`,
  );
  db.exec("BEGIN");
  try {
    for (const { id } of chats) threadQuotedReplies(db, id);
    noteMigrated(db, WHATSAPP_THREADS_KEY);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/** Reads once which stored messages answer another one, and makes the threads of them. */
export function threadStoredQuotes(db: DatabaseSync): void {
  if (hasMigrated(db, STORED_QUOTES_KEY)) return;
  const note = db.prepare(`UPDATE items SET answers_item_id = ? WHERE id = ?`);
  const chats = sqlAll<{ readonly id: string; readonly source: string }>(
    db,
    `SELECT id, source FROM containers c WHERE ${HAS_QUOTED_THREADS_SQL}`,
  );
  db.exec("BEGIN");
  try {
    for (const chat of chats) {
      const messages = sqlAll<{
        readonly id: string;
        readonly snippet: string;
        readonly rich_codec: number;
        readonly rich_ir_blob: Uint8Array;
      }>(
        db,
        `SELECT i.id, i.snippet, b.rich_codec, b.rich_ir_blob
         FROM items i JOIN item_blobs b ON b.item_rowid = i.rowid WHERE i.container_id = ?`,
        chat.id,
      );
      for (const { id, snippet, rich_codec: codec, rich_ir_blob: blob } of messages) {
        const { blocks } = decodeMessageBody(codec, blob, snippet) as {
          readonly blocks?: ReadonlyArray<StoredChatBlock>;
        };
        const answered = readAnsweredExternalId(blocks);
        if (answered !== undefined) note.run(`${chat.source}-msg:${chat.id}:${answered}`, id);
      }
      threadQuotedReplies(db, chat.id);
    }
    noteMigrated(db, STORED_QUOTES_KEY);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/** Has search go once over the answers to messages that were deleted before quotes followed that. */
export function queueDeletedQuotes(db: DatabaseSync): void {
  if (hasMigrated(db, DELETED_QUOTES_KEY)) return;
  db.exec(
    `INSERT OR IGNORE INTO search_reindex_queue(item_rowid)
     SELECT i.rowid FROM items i INDEXED BY idx_items_replies
     CROSS JOIN items gone ON gone.id = i.answers_item_id AND gone.container_id = i.container_id
     WHERE (i.answers_item_id IS NOT NULL OR i.parent_item_id IS NOT NULL)
       AND (gone.flags_mask & ${String(DELETED_FLAG)}) != 0`,
  );
  noteMigrated(db, DELETED_QUOTES_KEY);
}
