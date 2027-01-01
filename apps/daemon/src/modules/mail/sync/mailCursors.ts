// @effect-diagnostics globalDate:off
import { sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";

/** Reads one value the mail sync remembers between runs. */
export function readMailCursor(store: Pick<StoreDb, "db">, name: string): string | undefined {
  return sqlGet<{ readonly cursor_value: string }>(
    store.db,
    `SELECT cursor_value FROM sync_cursors WHERE account_id = 'mail:config' AND container_id = ?`,
    name,
  )?.cursor_value;
}

export function writeMailCursor(store: StoreDb, name: string, value: string): void {
  if (readMailCursor(store, name) === value) return;
  store.db
    .prepare(
      `INSERT OR REPLACE INTO sync_cursors(account_id, container_id, cursor_value, updated_at)
       VALUES ('mail:config', ?, ?, ?)`,
    )
    .run(name, value, Date.now());
}
