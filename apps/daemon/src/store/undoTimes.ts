// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import * as Schema from "effect/Schema";

import { AgentUndoSeconds, OwnUndoSeconds, type UndoTimes } from "@airdust/contracts";

import { sqlGet } from "./queryRows.ts";

const ROW_ID = "system:undo-times";
const USUAL: UndoTimes = { own: 8, agents: 60 };

const isOwnUndoSeconds = Schema.is(OwnUndoSeconds);
const isAgentUndoSeconds = Schema.is(AgentUndoSeconds);

/** SQL for how many milliseconds a message waits, never more than `usualMs`. */
export function undoMsSql(who: keyof UndoTimes, usualMs: number): string {
  return `min(${String(usualMs)}, coalesce((SELECT CAST(chosen.cursor_value AS INTEGER) * 1000
    FROM sync_cursors chosen WHERE chosen.account_id = '${ROW_ID}'
      AND chosen.container_id = '${who}'), ${String(usualMs)}))`;
}

function readSeconds(db: DatabaseSync, who: keyof UndoTimes): number | undefined {
  const row = sqlGet<{ readonly seconds: number }>(
    db,
    `SELECT CAST(cursor_value AS INTEGER) AS seconds FROM sync_cursors
     WHERE account_id = ? AND container_id = ?`,
    ROW_ID,
    who,
  );
  return row?.seconds;
}

/** Reads how long the person can take back what they send, and what agents send by themselves. */
export function readUndoTimes(db: DatabaseSync): UndoTimes {
  const own = readSeconds(db, "own");
  const agents = readSeconds(db, "agents");
  return {
    own: isOwnUndoSeconds(own) ? own : USUAL.own,
    agents: isAgentUndoSeconds(agents) ? agents : USUAL.agents,
  };
}

/** Stores one of the two times, for what is sent from now on. */
export function saveUndoTime(db: DatabaseSync, who: unknown, seconds: unknown): void {
  const isKnown =
    (who === "own" && isOwnUndoSeconds(seconds)) ||
    (who === "agents" && isAgentUndoSeconds(seconds));
  if (!isKnown) throw new Error("Choose one of the times to undo");
  db.prepare(
    `INSERT INTO sync_cursors(account_id, container_id, cursor_value, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(account_id, container_id)
     DO UPDATE SET cursor_value = excluded.cursor_value, updated_at = excluded.updated_at`,
  ).run(ROW_ID, String(who), String(seconds), Date.now());
}
