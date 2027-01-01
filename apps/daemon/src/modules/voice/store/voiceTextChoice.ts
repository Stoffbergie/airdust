// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import { parseJsonSafe, sqlGet } from "../../../store/queryRows.ts";

/** Where the choice is kept, under an account that is none. */
const VOICE_CHOICE_ROW = "system:voice-texts";
const CHOICE_ID = "choice";

/** Whether voice messages are written out, and from which moment that goes by itself. */
export interface VoiceTextChoice {
  readonly isOn: boolean;
  readonly fromMs: number;
}

interface KeptChoice extends VoiceTextChoice {
  /** True while this Mac cannot write out speech. The choice is there again once it can. */
  readonly isPaused?: boolean | undefined;
}

function readKeptChoice(db: DatabaseSync): KeptChoice | undefined {
  const row = sqlGet<{ readonly cursor_value: string }>(
    db,
    `SELECT cursor_value FROM sync_cursors WHERE account_id = ? AND container_id = ?`,
    VOICE_CHOICE_ROW,
    CHOICE_ID,
  );
  return row && parseJsonSafe<KeptChoice | undefined>(row.cursor_value, undefined);
}

export function saveVoiceTextChoice(db: DatabaseSync, choice: KeptChoice): void {
  db.prepare(
    `INSERT INTO sync_cursors(account_id, container_id, cursor_value, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(account_id, container_id)
     DO UPDATE SET cursor_value = excluded.cursor_value, updated_at = excluded.updated_at`,
  ).run(VOICE_CHOICE_ROW, CHOICE_ID, JSON.stringify(choice), Date.now());
}

/** What was chosen, or nothing where macOS cannot write out speech. */
export function readVoiceTextChoice(db: DatabaseSync): VoiceTextChoice | undefined {
  const kept = readKeptChoice(db);
  return kept?.isPaused === true ? undefined : kept;
}

/** Starts with what comes in from now on, or as it was chosen before. */
export function openVoiceTextChoice(db: DatabaseSync, canHear: boolean): void {
  const kept = readKeptChoice(db);
  if (!canHear && kept === undefined) return;
  saveVoiceTextChoice(db, { isOn: true, fromMs: Date.now(), ...kept, isPaused: !canHear });
}
