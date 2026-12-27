// @effect-diagnostics globalDate:off
import { sqlAll, sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { updateChatContainerMeta } from "../chatContainerMeta.ts";

/** Clears sync cursors once for Teams conversations still holding legacy card fallback items. */
export function resetStaleTeamsCardContainers(store: StoreDb, accountId: string): void {
  const cursorKey = `teams_cards_reparse_v1:${accountId}`;
  const done = sqlGet<{ readonly cursor_value: string }>(
    store.db,
    `SELECT cursor_value FROM sync_cursors WHERE account_id = ? AND container_id = ?`,
    accountId,
    cursorKey,
  );
  if (done !== undefined) return;
  const rows = sqlAll<{ readonly container_id: string }>(
    store.db,
    `SELECT DISTINCT container_id FROM items
     WHERE account_id = ? AND source = 'teams'
       AND (snippet LIKE '%go.skype.com/cards.unsupported%'
            OR snippet LIKE '%Card - access it on %')`,
    accountId,
  );
  store.transaction(() => {
    for (const { container_id } of rows) {
      updateChatContainerMeta(store, container_id, {
        activityKey: undefined,
        completeToMs: undefined,
      });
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
