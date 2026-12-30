// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

/**
 * SQL for the state a queued row goes back to when it is not sent. A mail that may have been sent
 * before keeps saying so until its copy is found in Sent.
 */
export function heldStateSql(state: "cancelled" | "failed" | "staged_no_send"): string {
  return `CASE WHEN json_extract(payload_json, '$.mayHaveBeenSent') = 1 THEN 'uncertain' ELSE '${state}' END`;
}

/**
 * Settles what was on its way when Airdust stopped. A message may have arrived, so it is in doubt.
 * A reaction goes out again after its time to be stopped, as a second one changes nothing.
 */
export function settleInterrupted(db: DatabaseSync): void {
  db.prepare(
    `UPDATE outbox SET updated_at = ?1,
       created_at = iif(payload_json ->> '$.reaction' IS NULL, created_at, ?1),
       state = iif(payload_json ->> '$.reaction' IS NULL, 'uncertain', 'pending_undo')
     WHERE state = 'dispatching'`,
  ).run(Date.now());
}
