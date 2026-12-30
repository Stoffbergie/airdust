import { IS_UNREAD_SQL } from "../store/ChatListQuery.ts";
import { COMES_TO_INBOX_SQL, comesToInbox, readDefaultNotifyRule } from "../store/chatNotify.ts";
import { sqlAll } from "../store/queryRows.ts";
import { IS_SKIPPED_SQL } from "../store/quotedThreads.ts";
import {
  HAS_QUOTED_THREADS_SQL,
  MENTION_FLAG,
  isShownFromSql,
  READ_FLAG,
  SHOWN_IN_CHANNEL_SQL,
  UNNAMED_FLAG,
} from "../store/shownInChannel.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { chatReadUpToMs, readChatContainerMeta } from "./chatContainerMeta.ts";
import { comesWithPosts, type ParsedChatMessage } from "./chatMessage.ts";
import { buildChatMessageId, type ChatMessageTarget } from "./chatMessageStore.ts";

const IS_UNREAD_FOR_PERSON_SQL = `(i.flags_mask & ${String(READ_FLAG | 8)}) = 0
  AND (c.kind = 'dm' OR (i.flags_mask & ${String(MENTION_FLAG | UNNAMED_FLAG)}) != 0 OR ${COMES_TO_INBOX_SQL}
    OR i.id = (SELECT target_id FROM inbox_items WHERE id = 'chat-inbox:' || c.id))`;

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
       FROM containers c WHERE c.id = ?1 AND i.container_id = c.id
         AND ${IS_UNREAD_FOR_PERSON_SQL} AND ${matchSql}`,
    )
    .run(containerId, ...params);
  return Number(result.changes) > 0;
}

/**
 * Marks one message read that was dealt with by itself, such as from its notification, after the
 * inbox row of its conversation moved on to a newer one. Returns whether that is new.
 */
export function markPassedMessageRead(
  store: StoreDb,
  { inboxId, itemId }: { readonly inboxId: string; readonly itemId: string },
): boolean {
  const result = store.db
    .prepare(
      `UPDATE items SET flags_mask = flags_mask | ${String(READ_FLAG)}
       WHERE id = ? AND (flags_mask & ${String(READ_FLAG)}) = 0
         AND container_id = (
           SELECT channel_id FROM inbox_items WHERE id = ? AND target_id != items.id)`,
    )
    .run(itemId, inboxId);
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
 * Marks the replies read that a window shows now, up to where the person has read. One that only
 * comes into the conversation later was not seen there, and one that waits there for the message it
 * answers was.
 */
export function markShownRepliesRead(
  store: StoreDb,
  containerId: string,
  shown: { readonly fromMs: number; readonly upToMs: number },
): boolean {
  return markRead(
    store,
    containerId,
    `(i.answers_item_id IS NOT NULL OR i.parent_item_id IS NOT NULL)
     AND (i.parent_item_id IS NOT NULL OR NOT ${IS_SKIPPED_SQL})
     AND i.created_at <= ?2 AND ${isShownFromSql("?3")}`,
    shown.upToMs,
    shown.fromMs,
  );
}

/**
 * Marks the replies read that somebody saw in Teams or Slack itself, which had them read up to
 * here. Where threads are made of quotes, its conversation shows every reply.
 */
export function markProviderReadReplies(
  store: StoreDb,
  containerId: string,
  readUpToMs: number,
): boolean {
  return markRead(
    store,
    containerId,
    `i.parent_item_id IS NOT NULL AND i.created_at <= ?
     AND (${HAS_QUOTED_THREADS_SQL} OR ${SHOWN_IN_CHANNEL_SQL})`,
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

/** Lists the threads of a conversation with something unread for the person, newest first. */
export function listUnreadThreads(store: StoreDb, containerId: string): ReadonlyArray<string> {
  return sqlAll<{ readonly id: string }>(
    store.db,
    `SELECT i.parent_item_id AS id FROM items i JOIN containers c ON c.id = i.container_id
     LEFT JOIN inbox_items n ON n.id = 'chat-inbox:' || c.id
     WHERE c.id = ? AND i.parent_item_id IS NOT NULL
       AND ${IS_UNREAD_FOR_PERSON_SQL} AND ${IS_UNREAD_SQL}
     GROUP BY i.parent_item_id ORDER BY MAX(i.created_at) DESC`,
    containerId,
  ).map(({ id }) => id);
}

/** Marks the replies of every thread in a conversation read, and returns whether any was new. */
export function markAllRepliesRead(store: StoreDb, containerId: string): boolean {
  return markRead(store, containerId, `i.parent_item_id IS NOT NULL`);
}

/** Marks every stored reply in a thread read, and returns whether one was not read yet. */
export function markThreadRepliesRead(
  store: StoreDb,
  containerId: string,
  parentId: string,
): boolean {
  return markRead(store, containerId, `i.parent_item_id = ?`, parentId);
}

/** Lists the replies for the person that are not stored yet, or were not for them until now. */
export function listArrivingReplies(
  store: StoreDb,
  target: ChatMessageTarget,
  messages: ReadonlyArray<ParsedChatMessage>,
): ReadonlyArray<string> {
  const { notify } = readChatContainerMeta(store, target.containerId);
  const defaultRule = readDefaultNotifyRule(store.db, target.containerId);
  const ids = messages
    .filter((message) => message.parentExternalId !== undefined)
    .map((message) => ({ ...message, comesWithPosts: comesWithPosts(message) }))
    .filter((message) => message.isMention || comesToInbox(message, notify, defaultRule))
    .map((message) => buildChatMessageId(target, message.externalId));
  if (ids.length === 0) return ids;
  const known = sqlAll<{ readonly id: string }>(
    store.db,
    `SELECT i.id FROM items i JOIN containers c ON c.id = i.container_id
     WHERE ((i.flags_mask & ${String(MENTION_FLAG)}) != 0 OR ${COMES_TO_INBOX_SQL})
       AND i.id IN (SELECT value FROM json_each(?))`,
    JSON.stringify(ids),
  ).map((row) => row.id);
  return ids.filter((id) => !known.includes(id));
}

/**
 * Takes replies from before the account was added as read, except those the conversation shows as
 * unread. Where threads are made of quotes, the provider says how far they were read. Looks at all
 * stored replies when none are given.
 */
export function markOldRepliesRead(
  store: StoreDb,
  containerId: string,
  ids?: ReadonlyArray<string>,
): void {
  if (ids?.length === 0) return;
  const meta = readChatContainerMeta(store, containerId);
  const { assumedReadMs = 0, providerReadMs } = meta;
  const isGiven = ids === undefined ? "?" : "i.id IN (SELECT value FROM json_each(?))";
  markRead(
    store,
    containerId,
    `i.parent_item_id IS NOT NULL AND i.created_at <= IIF(${HAS_QUOTED_THREADS_SQL}, ?, ?)
     AND ${isGiven}
     AND NOT (i.created_at > ? AND ${SHOWN_IN_CHANNEL_SQL})`,
    providerReadMs ?? assumedReadMs,
    assumedReadMs,
    ids === undefined ? 1 : JSON.stringify(ids),
    chatReadUpToMs(meta) ?? 0,
  );
}
