// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeOS from "node:os";

import { sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";

const TEAMS_APP_ID = "system:teams-app";
const STARTED_ID = "started";

/** Finds the run of the Teams app that Airdust started and did not see end, also before a restart. */
export function readStartedTeams(store: StoreDb): string | undefined {
  const macStartedAtMs = Date.now() - NodeOS.uptime() * 1000;
  return sqlGet<{ readonly cursor_value: string }>(
    store.db,
    `SELECT cursor_value FROM sync_cursors
     WHERE account_id = ? AND container_id = ? AND updated_at > ?`,
    TEAMS_APP_ID,
    STARTED_ID,
    macStartedAtMs,
  )?.cursor_value;
}

export function rememberStartedTeams(store: StoreDb, runId: string): void {
  store.db
    .prepare(
      `INSERT OR REPLACE INTO sync_cursors(account_id, container_id, cursor_value, updated_at)
       VALUES (?, ?, ?, ?)`,
    )
    .run(TEAMS_APP_ID, STARTED_ID, runId, Date.now());
}

export function forgetStartedTeams(store: StoreDb): void {
  store.db
    .prepare(`DELETE FROM sync_cursors WHERE account_id = ? AND container_id = ?`)
    .run(TEAMS_APP_ID, STARTED_ID);
}
