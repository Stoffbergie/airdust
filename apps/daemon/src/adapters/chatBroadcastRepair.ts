// @effect-diagnostics globalDate:off
import { COMES_TO_INBOX_SQL } from "../store/chatNotify.ts";
import { sqlAll, sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { updateChatContainerMeta } from "./chatContainerMeta.ts";

/** Settles an unflagged open chat inbox row whose target message no longer qualifies for Inbox. */
export function settleUnqualifiedChatInboxRow(store: StoreDb, containerId: string): boolean {
  const inboxId = `chat-inbox:${containerId}`;
  const row = sqlGet<{ readonly target_id: string }>(
    store.db,
    `SELECT target_id FROM inbox_items WHERE id = ? AND state = 'open' AND flagged = 0`,
    inboxId,
  );
  if (row === undefined) return false;
  const stillQualifies = sqlGet<{ readonly ok: number }>(
    store.db,
    `SELECT 1 AS ok FROM items i JOIN containers c ON c.id = i.container_id
     WHERE i.id = ? AND ${COMES_TO_INBOX_SQL}`,
    row.target_id,
  );
  if (stillQualifies !== undefined) return false;
  const result = store.db
    .prepare(
      `UPDATE inbox_items SET state = 'settled', unread = 0, rev = rev + 1
       WHERE id = ? AND state = 'open' AND flagged = 0`,
    )
    .run(inboxId);
  return Number(result.changes) > 0;
}

/**
 * Clears sync cursors once for open channel inbox rows that may have been surfaced by legacy
 * broadcast mentions (`@here`/`@channel`/`@everyone`) so the next pass re-parses them cleanly.
 */
export function resetStaleBroadcastMentionContainers(store: StoreDb, accountId: string): void {
  const cursorKey = `chat_broadcast_mention_v1:${accountId}`;
  const done = sqlGet<{ readonly cursor_value: string }>(
    store.db,
    `SELECT cursor_value FROM sync_cursors WHERE account_id = ? AND container_id = ?`,
    accountId,
    cursorKey,
  );
  if (done !== undefined) return;
  const rows = sqlAll<{ readonly container_id: string }>(
    store.db,
    `SELECT DISTINCT c.id AS container_id
     FROM containers c
     JOIN inbox_items n ON n.id = 'chat-inbox:' || c.id
     JOIN items i ON i.id = n.target_id
     WHERE c.account_id = ? AND n.state = 'open' AND n.flagged = 0 AND (i.flags_mask & 16) != 0`,
    accountId,
  );
  store.transaction(() => {
    for (const { container_id } of rows) {
      updateChatContainerMeta(store, container_id, { activityKey: undefined });
    }
    store.db
      .prepare(
        `INSERT INTO sync_cursors(account_id, container_id, cursor_value, updated_at)
         VALUES (?, ?, 'done', ?)
         ON CONFLICT(account_id, container_id) DO UPDATE SET cursor_value = excluded.cursor_value`,
      )
      .run(accountId, cursorKey, Date.now());
  });
}
