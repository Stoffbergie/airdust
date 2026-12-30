import type { ChatSourceId } from "@airdust/contracts";

import { querySourceConfigs } from "../store/AgentDraftQueries.ts";
import { COMES_TO_INBOX_SQL, comesToInbox, readDefaultNotifyRule } from "../store/chatNotify.ts";
import { sqlGet } from "../store/queryRows.ts";
import { isThreadedByQuotes } from "../store/quotedThreads.ts";
import { DELETED_FLAG, IS_THREAD_REPLY_SQL } from "../store/shownInChannel.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import {
  chatReadUpToMs,
  isChatInboxKeptUnread,
  noteInboxRowLeft,
  readChatContainerMeta,
  updateChatContainerMeta,
} from "./chatContainerMeta.ts";
import { buildChatFileNamesSql } from "./chatFileNames.ts";
import { IS_NOT_DONE_SQL } from "./chatInboxCandidates.ts";
import {
  buildChatInboxId,
  readConnectedAtMs,
  refreshChatInboxLabels,
  refreshChatInboxRow,
} from "./chatInboxProjection.ts";

const OWN_FLAG = 8;

function findNewestUnreadMessageId(
  store: StoreDb,
  source: ChatSourceId,
  containerId: string,
): string | undefined {
  const meta = readChatContainerMeta(store, containerId);
  const keptId = isChatInboxKeptUnread(meta) ? meta.keptUnreadId : undefined;
  const readUpToMs = chatReadUpToMs(meta) ?? 0;
  const bringUnread = querySourceConfigs(store.db)[source].startMode === "unread";
  const connectedAtMs = readConnectedAtMs(store, source);
  const threadsReadUpToMs = isThreadedByQuotes(store.db, containerId)
    ? 0
    : Math.min(readUpToMs, connectedAtMs);
  const afterMs = (readMs: number) => (bringUnread ? readMs : Math.max(readMs, connectedAtMs));
  return sqlGet<{ readonly id: string }>(
    store.db,
    `SELECT i.id FROM items i JOIN containers c ON c.id = i.container_id
     WHERE c.id = ? AND (i.id = ? OR (${IS_NOT_DONE_SQL}
         AND i.created_at > IIF(${IS_THREAD_REPLY_SQL}, ?, ?)))
       AND (i.flags_mask & ${String(OWN_FLAG | DELETED_FLAG)}) = 0
       AND ${COMES_TO_INBOX_SQL}
     ORDER BY i.created_at DESC, i.external_id DESC LIMIT 1`,
    containerId,
    keptId ?? null,
    afterMs(threadsReadUpToMs),
    afterMs(readUpToMs),
  )?.id;
}

function showMessageInInboxRow(store: StoreDb, containerId: string, itemId: string): void {
  store.db
    .prepare(
      `UPDATE inbox_items
       SET target_id = i.id, thread_id = i.thread_id, arrived_at = i.created_at, unread = 1,
           snippet = COALESCE(${buildChatFileNamesSql("i.id")}, '')
       FROM items i WHERE inbox_items.id = ? AND i.id = ?`,
    )
    .run(buildChatInboxId(containerId), itemId);
  refreshChatInboxRow(store, containerId);
  refreshChatInboxLabels(store);
}

/** Whether a reaction of this moment may bring a conversation in, which is as a mention would. */
export function mayBringReactionIn(store: StoreDb, containerId: string, atMs: number): boolean {
  return comesToInbox(
    { isMention: true, comesWithPosts: false, createdAtMs: atMs },
    readChatContainerMeta(store, containerId).notify,
    readDefaultNotifyRule(store.db, containerId),
  );
}

/**
 * Takes a message that does not belong in the inbox out of it, unless the person flagged it, marked
 * it unread or had it come back later. What a group brought in while it was small stays until read.
 * Its row moves to the newest unread one that does belong there, or else goes away. The
 * conversation itself stays as unread as it was, and an unread mention that is only downloaded
 * later still comes in.
 */
export function removeUnwantedInboxMessage(store: StoreDb, containerId: string): boolean {
  const inboxId = buildChatInboxId(containerId);
  const row = sqlGet<{
    readonly source: ChatSourceId;
    readonly unread: number;
    readonly arrived_at: number;
    readonly is_reaction: number;
  }>(
    store.db,
    `SELECT n.source, n.unread, n.arrived_at,
            (i.flags_mask & ${String(OWN_FLAG)}) != 0 AS is_reaction
     FROM inbox_items n
     JOIN items i ON i.id = n.target_id JOIN containers c ON c.id = i.container_id
     LEFT JOIN local_triage_intent t ON t.inbox_id = n.id
     WHERE n.id = ? AND n.state = 'open' AND n.flagged = 0
       AND NOT (n.unread = 1 AND n.arrived_at <= IFNULL(c.meta_json ->> '$.smallGroupToMs', 0))
       AND IFNULL(t.woke_at, 0) < n.arrived_at
       AND ((i.flags_mask & ${String(OWN_FLAG)}) != 0 OR NOT ${COMES_TO_INBOX_SQL})`,
    inboxId,
  );
  if (row === undefined) return false;
  if (row.is_reaction === 1 && mayBringReactionIn(store, containerId, row.arrived_at)) return false;
  const isKeptUnread = isChatInboxKeptUnread(readChatContainerMeta(store, containerId));
  if (row.unread === 1 && isKeptUnread) return false;
  noteInboxRowLeft(store, containerId, inboxId);
  const unreadId = findNewestUnreadMessageId(store, row.source, containerId);
  if (unreadId !== undefined) {
    showMessageInInboxRow(store, containerId, unreadId);
    return true;
  }
  store.db.prepare(`DELETE FROM inbox_items WHERE id = ?`).run(inboxId);
  if (row.unread === 0) return true;
  const { inboxDoneMs = 0, ...meta } = readChatContainerMeta(store, containerId);
  const readMs = Math.min(chatReadUpToMs(meta) ?? 0, row.arrived_at);
  updateChatContainerMeta(store, containerId, { inboxDoneMs: Math.max(inboxDoneMs, readMs) });
  return true;
}

/** Moves an inbox row off a message its author deleted, to the newest one that is still unread. */
export function markProjectedChatMessageDeleted(
  store: StoreDb,
  containerId: string,
  itemId: string,
): void {
  const inboxId = buildChatInboxId(containerId);
  store.db.prepare(`UPDATE inbox_items SET rev = rev + 1 WHERE id = ?`).run(inboxId);
  const row = sqlGet<{ readonly source: ChatSourceId; readonly unread: number }>(
    store.db,
    `SELECT source, unread FROM inbox_items WHERE id = ? AND target_id = ?`,
    inboxId,
    itemId,
  );
  if (row === undefined) return;
  const unreadId =
    row.unread === 1 ? findNewestUnreadMessageId(store, row.source, containerId) : undefined;
  if (unreadId === undefined) {
    store.db
      .prepare(`UPDATE inbox_items SET snippet = 'Message deleted', unread = 0 WHERE id = ?`)
      .run(inboxId);
    return;
  }
  showMessageInInboxRow(store, containerId, unreadId);
}
