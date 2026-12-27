import { querySourceConfigs } from "../store/AgentDraftQueries.ts";
import { COMES_TO_INBOX_SQL } from "../store/chatNotify.ts";
import { sqlGet } from "../store/queryRows.ts";
import { IS_THREAD_REPLY_SQL, READ_FLAG } from "../store/shownInChannel.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import {
  chatReadUpToMs,
  isChatInboxKeptUnread,
  readChatContainerMeta,
  updateChatContainerMeta,
} from "./chatContainerMeta.ts";
import {
  buildChatInboxId,
  readConnectedAtMs,
  refreshChatInboxLabels,
  refreshChatInboxRow,
} from "./chatInboxProjection.ts";

const OWN_FLAG = 8;

/** Reading an inbox row covers a whole direct message, while a channel has to be settled. */
const INBOX_DONE_UP_TO_SQL = `IFNULL(
  c.meta_json ->> IIF(c.kind = 'dm', '$.inboxReadMs', '$.inboxPutAwayMs'), 0)`;

function findNewestUnreadMessageId(
  store: StoreDb,
  source: "teams" | "slack",
  containerId: string,
): string | undefined {
  const meta = readChatContainerMeta(store, containerId);
  const keptId = isChatInboxKeptUnread(meta) ? meta.keptUnreadId : undefined;
  const readUpToMs = chatReadUpToMs(meta) ?? 0;
  const bringUnread = querySourceConfigs(store.db)[source].startMode === "unread";
  const connectedAtMs = readConnectedAtMs(store, source);
  const threadsReadUpToMs = Math.max(Math.min(readUpToMs, connectedAtMs), meta.inboxDoneMs ?? 0);
  const afterMs = (readMs: number) => (bringUnread ? readMs : Math.max(readMs, connectedAtMs));
  return sqlGet<{ readonly id: string }>(
    store.db,
    `SELECT i.id FROM items i JOIN containers c ON c.id = i.container_id
     WHERE c.id = ? AND (i.id = ? OR (i.flags_mask & ${String(READ_FLAG)}) = 0 AND i.created_at >
         CASE WHEN ${IS_THREAD_REPLY_SQL} THEN ? ELSE MAX(?, ${INBOX_DONE_UP_TO_SQL}) END)
       AND (i.flags_mask & ${String(OWN_FLAG)}) = 0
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
       SET target_id = i.id, thread_id = i.thread_id, arrived_at = i.created_at,
           snippet = COALESCE(
             (SELECT group_concat(filename, ', ') FROM attachments WHERE item_id = i.id), ''
           )
       FROM items i WHERE inbox_items.id = ? AND i.id = ?`,
    )
    .run(buildChatInboxId(containerId), itemId);
  refreshChatInboxRow(store, containerId);
  refreshChatInboxLabels(store);
}

/**
 * Takes a message that does not belong in the inbox out of it, unless flagged. Its row moves to the
 * newest unread one that does, or else goes away. The conversation itself stays as unread as it
 * was, and an unread mention that is only downloaded later still comes in.
 */
export function removeUnwantedInboxMessage(store: StoreDb, containerId: string): boolean {
  const inboxId = buildChatInboxId(containerId);
  const row = sqlGet<{
    readonly source: "teams" | "slack";
    readonly unread: number;
    readonly arrived_at: number;
  }>(
    store.db,
    `SELECT n.source, n.unread, n.arrived_at FROM inbox_items n
     JOIN items i ON i.id = n.target_id JOIN containers c ON c.id = i.container_id
     WHERE n.id = ? AND n.state = 'open' AND n.flagged = 0 AND NOT ${COMES_TO_INBOX_SQL}`,
    inboxId,
  );
  if (row === undefined) return false;
  const unreadId =
    row.unread === 1 ? findNewestUnreadMessageId(store, row.source, containerId) : undefined;
  if (unreadId !== undefined) {
    showMessageInInboxRow(store, containerId, unreadId);
    return true;
  }
  store.db.prepare(`DELETE FROM inbox_items WHERE id = ?`).run(inboxId);
  const meta = readChatContainerMeta(store, containerId);
  const readMs = row.unread === 1 ? (chatReadUpToMs(meta) ?? 0) : row.arrived_at;
  updateChatContainerMeta(store, containerId, {
    inboxDoneMs: Math.max(meta.inboxDoneMs ?? 0, Math.min(readMs, row.arrived_at)),
  });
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
  const row = sqlGet<{ readonly source: "teams" | "slack"; readonly unread: number }>(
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
