// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import { ReplyWriterChoice } from "@airdust/contracts";

import { sqlGet } from "../../../store/queryRows.ts";

const ROW_ID = "system:reply-writer";
const CHOICE_ID = "choice";

/** Reads which program suggests replies. None does until the person chose one. */
export function readReplyWriterChoice(db: DatabaseSync): ReplyWriterChoice {
  const row = sqlGet<{ readonly cursor_value: string }>(
    db,
    `SELECT cursor_value FROM sync_cursors WHERE account_id = ? AND container_id = ?`,
    ROW_ID,
    CHOICE_ID,
  );
  return ReplyWriterChoice.literals.find((known) => known === row?.cursor_value) ?? "off";
}

export function saveReplyWriterChoice(db: DatabaseSync, choice: ReplyWriterChoice): void {
  db.prepare(
    `INSERT INTO sync_cursors(account_id, container_id, cursor_value, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(account_id, container_id)
     DO UPDATE SET cursor_value = excluded.cursor_value, updated_at = excluded.updated_at`,
  ).run(ROW_ID, CHOICE_ID, choice, Date.now());
}
