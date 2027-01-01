import { sqlAll, sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import {
  HAS_FILES_SQL,
  isBehindStuckPartSql,
  type OutboxLane,
  WAIT_FOR_DOUBT_MS,
} from "./outboxLanes.ts";
import { WAITS_FOR_NETWORK_SQL } from "./waitReasons.ts";

/** How long a message without a confirmation is looked for in each pass. */
const CONFIRMATION_WAIT_MS = 10 * 60_000;

/** SQL for when a queued message goes out: at once, or at its next try. */
export const SENDS_AT_SQL = `coalesce(send_at, created_at)`;

/** Lists the lanes in which something is due. */
export function listDueLanes(store: StoreDb, nowMs: number): Array<OutboxLane> {
  return sqlAll<{ readonly account_id: string; readonly has_files: number }>(
    store.db,
    `SELECT DISTINCT account_id, ${HAS_FILES_SQL} AS has_files FROM outbox
     WHERE state = 'pending_undo' AND ${SENDS_AT_SQL} <= ?`,
    nowMs,
  ).map((row) => ({ accountId: row.account_id, hasFiles: row.has_files === 1 }));
}

/** When the next message goes out, or no longer waits for one before it that is in doubt. */
export function nextSendAt(store: StoreDb, dueAfterMs: number): number | undefined {
  const next = sqlGet<{ readonly at: number | null }>(
    store.db,
    `SELECT min(at) AS at FROM (
       SELECT ${SENDS_AT_SQL} AS at FROM outbox WHERE state = 'pending_undo'
       UNION ALL
       SELECT updated_at + ${String(WAIT_FOR_DOUBT_MS)} FROM outbox WHERE state = 'uncertain')
     WHERE at > ?`,
    dueAfterMs,
  );
  return next?.at ?? undefined;
}

/** Whether a message should have left by now, or was sent lately without a confirmation. */
export function hasMessageUnderway(store: StoreDb, nowMs: number): boolean {
  const underway = sqlGet(
    store.db,
    `SELECT 1 FROM outbox
     WHERE (state IN ('pending_undo', 'dispatching') AND ${SENDS_AT_SQL} <= ?
         AND NOT ${isBehindStuckPartSql("outbox")})
       OR (state = 'uncertain' AND updated_at > ?) LIMIT 1`,
    nowMs,
    nowMs - CONFIRMATION_WAIT_MS,
  );
  return underway !== undefined;
}

/** Whether a queued message only goes out once there is a connection. */
export function waitsForNetwork(store: StoreDb, outboxId: string): boolean {
  const sql = `SELECT 1 FROM outbox WHERE id = ? AND ${WAITS_FOR_NETWORK_SQL}`;
  return sqlGet(store.db, sql, outboxId) !== undefined;
}
