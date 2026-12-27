import { COMES_TO_INBOX_SQL } from "../store/chatNotify.ts";
import { sqlAll } from "../store/queryRows.ts";
import {
  MENTION_FLAG,
  READ_FLAG,
  SHOWN_IN_CHANNEL_SQL,
  UNNAMED_FLAG,
} from "../store/shownInChannel.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { chatReadUpToMs, readChatContainerMeta } from "./chatContainerMeta.ts";

/**
 * Marks the messages `i` that match as read when they are for the person, or may be once everyone
 * in them can be told. Returns whether any was new.
 */
function markRead(
  store: StoreDb,
  containerId: string,
  matchSql: string,
  ...params: ReadonlyArray<string | number>
): boolean {
  const result = store.db
    .prepare(
      `UPDATE items AS i SET flags_mask = i.flags_mask | ${String(READ_FLAG)}
       FROM containers c WHERE c.id = ? AND i.container_id = c.id
         AND (i.flags_mask & ${String(READ_FLAG | 8)}) = 0
         AND (c.kind = 'dm' OR (i.flags_mask & ${String(MENTION_FLAG | UNNAMED_FLAG)}) != 0 OR ${COMES_TO_INBOX_SQL}
           OR i.id = (SELECT target_id FROM inbox_items WHERE id = 'chat-inbox:' || c.id))
         AND ${matchSql}`,
    )
    .run(containerId, ...params);
  return Number(result.changes) > 0;
}

/** Lists which of these messages were marked read. */
export function listReadMessages(
  store: StoreDb,
  ids: ReadonlyArray<string>,
): ReadonlyArray<string> {
  return sqlAll<{ readonly id: string }>(
    store.db,
    `SELECT id FROM items WHERE (flags_mask & ${String(READ_FLAG)}) != 0
       AND id IN (SELECT value FROM json_each(?))`,
    JSON.stringify(ids),
  ).map((row) => row.id);
}

/**
 * Marks the replies read that a conversation shows now, up to where the person has read it. One
 * that only comes into the conversation later was not seen there.
 */
export function markShownRepliesRead(
  store: StoreDb,
  containerId: string,
  readUpToMs: number,
): boolean {
  return markRead(
    store,
    containerId,
    `i.parent_item_id IS NOT NULL AND i.created_at <= ? AND ${SHOWN_IN_CHANNEL_SQL}`,
    readUpToMs,
  );
}

/**
 * Marks replies read that were just downloaded and that the conversation shows, up to where the
 * person had read it by then. One edited after that may only mention them since.
 */
export function markArrivedRepliesRead(
  store: StoreDb,
  containerId: string,
  readUpToMs: number,
  ids: ReadonlyArray<string>,
): void {
  if (ids.length === 0) return;
  markRead(
    store,
    containerId,
    `i.id IN (SELECT value FROM json_each(?))
     AND max(i.created_at, IFNULL(i.edited_at, 0)) <= ? AND ${SHOWN_IN_CHANNEL_SQL}`,
    JSON.stringify(ids),
    readUpToMs,
  );
}

/** Marks every stored reply in a thread read, and returns whether one was not read yet. */
export function markThreadRepliesRead(
  store: StoreDb,
  containerId: string,
  parentId: string,
): boolean {
  return markRead(store, containerId, `i.parent_item_id = ?`, parentId);
}

/**
 * Takes replies from before the account was added as read, except those the conversation shows as
 * unread. Looks at all stored replies when none are given.
 */
export function markOldRepliesRead(
  store: StoreDb,
  containerId: string,
  ids?: ReadonlyArray<string>,
): void {
  if (ids?.length === 0) return;
  const meta = readChatContainerMeta(store, containerId);
  const isGiven = ids === undefined ? "?" : "i.id IN (SELECT value FROM json_each(?))";
  markRead(
    store,
    containerId,
    `i.parent_item_id IS NOT NULL AND i.created_at <= ? AND ${isGiven}
     AND NOT (i.created_at > ? AND ${SHOWN_IN_CHANNEL_SQL})`,
    meta.assumedReadMs ?? 0,
    ids === undefined ? 1 : JSON.stringify(ids),
    chatReadUpToMs(meta) ?? 0,
  );
}
