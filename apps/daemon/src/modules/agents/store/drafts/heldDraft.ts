// @effect-diagnostics globalDate:off
import { sqlGet } from "../../../../store/queryRows.ts";
import type { StoreDb } from "../../../../store/StoreDb.ts";

/** Whether the person does not see a draft yet. */
export function isDraftHeld(store: StoreDb, id: string): boolean {
  const sql = `SELECT 1 FROM inbox_items WHERE id = ? AND state = 'held'`;
  return sqlGet(store.db, sql, id) !== undefined;
}

function showDrafts(store: StoreDb, condition: string, value: string | number): void {
  const { changes } = store.db
    .prepare(
      `UPDATE inbox_items SET state = 'open', arrived_at = ?, rev = rev + 1
       WHERE state = 'held' AND ${condition}`,
    )
    .run(Date.now(), value);
  if (changes > 0) store.bumpRevision();
}

/** Shows a draft that its assistant gave again. Does nothing to one the person sees already. */
export function showHeldDraft(store: StoreDb, id: string): void {
  showDrafts(store, "id = ?", id);
}

/** Shows what was held since before a moment, and says whether others are still held. */
export function showHeldDraftsFrom(store: StoreDb, beforeMs: number): { readonly isDone: boolean } {
  showDrafts(store, "arrived_at <= ?", beforeMs);
  const held = sqlGet(store.db, `SELECT 1 FROM inbox_items WHERE state = 'held' LIMIT 1`);
  return { isDone: held === undefined };
}
