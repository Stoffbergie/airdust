// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

/**
 * SQL for the state a queued row goes back to when it is not sent. A mail that may have been sent
 * before keeps saying so until its copy is found in Sent.
 */
export function heldStateSql(state: "cancelled" | "failed" | "staged_no_send"): string {
  return `CASE WHEN json_extract(payload_json, '$.mayHaveBeenSent') = 1 THEN 'uncertain' ELSE '${state}' END`;
}

const IS_REACTION_SQL = `payload_json ->> '$.reaction.isOn' = 1`;
const IS_TAKING_BACK_SQL = `payload_json ->> '$.reaction.isOn' = 0`;

/**
 * Settles what was on its way when Airdust stopped. A message may have arrived, so it is in doubt.
 * A reaction goes out again after its time to be stopped, as a second one changes nothing. Taking
 * one back is left to the person, as somebody can have put it there again since.
 */
export function settleInterrupted(db: DatabaseSync): void {
  db.prepare(
    `UPDATE outbox SET updated_at = ?1,
       created_at = iif(${IS_REACTION_SQL}, ?1, created_at),
       provider_ref = iif(${IS_TAKING_BACK_SQL}, 'Airdust stopped before this was done.', provider_ref),
       state = CASE WHEN ${IS_REACTION_SQL} THEN 'pending_undo'
         WHEN ${IS_TAKING_BACK_SQL} THEN 'failed' ELSE 'uncertain' END
     WHERE state = 'dispatching'`,
  ).run(Date.now());
}
