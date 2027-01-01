// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import { NO_MORE_TRIES_SQL } from "../outbox/quietTries.ts";
import { sqlGet } from "./queryRows.ts";

/**
 * SQL for the state a queued row goes back to when it is not sent. A mail that may have been sent
 * before keeps saying so until its copy is found in Sent.
 */
export function heldStateSql(state: "cancelled" | "failed" | "staged_no_send"): string {
  return `CASE WHEN json_extract(payload_json, '$.mayHaveBeenSent') = 1 THEN 'uncertain' ELSE '${state}' END`;
}

/** A reaction that changes nothing when it is added a second time. */
const IS_SAFE_AGAIN_SQL = `(payload_json ->> '$.reaction.isOn' = 1 AND account_id NOT LIKE 'whatsapp:%')`;
const IS_REACTION_SQL = `payload_json ->> '$.reaction.isOn' IS NOT NULL`;

/**
 * Settles what was on its way when Airdust stopped. A message may have arrived, so it is in doubt
 * until Airdust looked for it. A reaction goes out again after its time to be stopped, as a second
 * one changes nothing. Taking one back is left to the person, as somebody can have put it there
 * again since. So is one in WhatsApp, where it would replace what the person picked since.
 */
function settleInterrupted(db: DatabaseSync): void {
  db.prepare(
    `UPDATE outbox SET updated_at = ?1,
       payload_json = json_set(payload_json, '$.triedAt', updated_at,
         '$.tries', coalesce(payload_json ->> '$.tries', 0) + 1),
       created_at = iif(${IS_SAFE_AGAIN_SQL}, ?1, created_at),
       provider_ref = CASE WHEN ${IS_SAFE_AGAIN_SQL} THEN provider_ref
         WHEN ${IS_REACTION_SQL} THEN 'Airdust stopped before this was done.' ELSE provider_ref END,
       state = CASE WHEN ${IS_SAFE_AGAIN_SQL} THEN 'pending_undo'
         WHEN ${IS_REACTION_SQL} THEN 'failed' ELSE 'uncertain' END
     WHERE state = 'dispatching'`,
  ).run(Date.now());
}

const DONE_KEY = "quiet_tries_v1";
/** What was written this long ago, the person no longer expects to go out by itself. */
const JUST_WRITTEN_MS = 10 * 60_000;

/**
 * Runs once, when the first version that tries again by itself opens a store. What an older version
 * left waiting or in doubt is never sent by itself: it says that it was not sent, or is only looked
 * for. What was written a moment ago still goes out.
 */
function settleLeftFromBefore(db: DatabaseSync): void {
  const isDone = sqlGet(
    db,
    `SELECT 1 FROM sync_cursors WHERE account_id = '_migration' AND container_id = ?`,
    DONE_KEY,
  );
  if (isDone !== undefined) return;
  const now = Date.now();
  db.prepare(
    `UPDATE outbox SET state = ${heldStateSql("failed")}, provider_ref = 'error:left_waiting',
       updated_at = ?1
     WHERE state = 'pending_undo' AND created_at < ?2`,
  ).run(now, now - JUST_WRITTEN_MS);
  db.exec(`UPDATE outbox SET payload_json = ${NO_MORE_TRIES_SQL} WHERE state = 'uncertain'`);
  db.prepare(
    `INSERT OR IGNORE INTO sync_cursors(account_id, container_id, cursor_value, updated_at)
     VALUES ('_migration', ?, '1', 0)`,
  ).run(DONE_KEY);
}

/** Settles everything unsent that the last run left behind, before anything can go out. */
export function settleUnsent(db: DatabaseSync): void {
  settleInterrupted(db);
  settleLeftFromBefore(db);
}
