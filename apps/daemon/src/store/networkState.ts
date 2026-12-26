// @effect-diagnostics globalDate:off
import { parseJsonSafe, sqlGet } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

const NETWORK_ID = "system:network";
const STATE_ID = "state";

/** What has to be known about the network after a restart. */
export interface StoredNetworkState {
  /** The person asked to stay offline until they say otherwise. */
  readonly isStayingOffline: boolean;
  readonly lastSyncedAt?: number | undefined;
}

export function readNetworkState(store: StoreDb): StoredNetworkState {
  const row = sqlGet<{ readonly cursor_value: string }>(
    store.db,
    `SELECT cursor_value FROM sync_cursors WHERE account_id = ? AND container_id = ?`,
    NETWORK_ID,
    STATE_ID,
  );
  const stored = parseJsonSafe<Partial<StoredNetworkState>>(row?.cursor_value ?? "{}", {});
  return { ...stored, isStayingOffline: stored.isStayingOffline === true };
}

export function writeNetworkState(store: StoreDb, state: StoredNetworkState): void {
  store.db
    .prepare(
      `INSERT INTO sync_cursors(account_id, container_id, cursor_value, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(account_id, container_id)
       DO UPDATE SET cursor_value = excluded.cursor_value, updated_at = excluded.updated_at`,
    )
    .run(NETWORK_ID, STATE_ID, JSON.stringify(state), Date.now());
}
