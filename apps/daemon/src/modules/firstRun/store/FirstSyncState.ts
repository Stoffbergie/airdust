import type { StoreDb } from "../../../store/StoreDb.ts";

const FIRST_SYNC_SETTING_ID = "first-sync";

/** Whether this store has ever been filled by a complete pass over the local sources. */
export function hasFinishedFirstSync(store: StoreDb): boolean {
  const row = store.db
    .prepare("SELECT 1 FROM source_settings WHERE id = ?")
    .get(FIRST_SYNC_SETTING_ID);
  return row !== undefined;
}

export function markFirstSyncFinished(store: StoreDb, nowMs: number): void {
  store.db
    .prepare(
      `INSERT OR IGNORE INTO source_settings(id, config_json, updated_at)
       VALUES (?, '{"finished":true}', ?)`,
    )
    .run(FIRST_SYNC_SETTING_ID, nowMs);
}
