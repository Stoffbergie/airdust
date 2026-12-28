import type { DatabaseSync } from "node:sqlite";

import { isPlaceholderAccount } from "@airdust/shared/accountKey";

import { OWN_NOTES_ACCOUNT_ID } from "./OwnNotes.ts";
import { sqlGet } from "./queryRows.ts";
import { ensureAccountPartitions } from "./schema.ts";

const SWITCHABLE_SOURCES = new Set(["mail", "calendar", "notes", "reminders", "teams", "slack"]);

function isSourceSwitchedOff(db: DatabaseSync, source: string): boolean {
  if (!SWITCHABLE_SOURCES.has(source)) return false;
  const row = sqlGet<{ readonly isOff: number | null }>(
    db,
    `SELECT json_extract(config_json, ?) AS isOff FROM source_settings WHERE id = 'default'`,
    `$.${source}.isOff`,
  );
  return row?.isOff === 1;
}

/** Input fields required to upsert an account row and its FTS5 partitions. */
export interface UpsertAccountFields {
  readonly id: string;
  readonly source: string;
  readonly displayName: string;
  readonly label: string;
  readonly address: string;
  readonly isPersonal: boolean;
  readonly freshness: string;
  readonly enabled: boolean;
  readonly metaJson?: string | undefined;
}

/** SQL for the label an account has once new fields for it are stored. */
const NEXT_LABEL_SQL = `CASE
  WHEN accounts.label = '' OR accounts.label = accounts.address OR accounts.label = accounts.display_name
    OR (accounts.source = 'slack' AND accounts.display_name = accounts.label || ' (' || accounts.address || ')')
    THEN excluded.label
  ELSE accounts.label
END`;

/** SQL for whether the new fields differ. Accounts are stored in each pass, mostly as they were. */
const HAS_NEW_FIELDS_SQL = `accounts.display_name != excluded.display_name
  OR accounts.address != excluded.address OR accounts.freshness != excluded.freshness
  OR (excluded.meta_json != '{}' AND accounts.meta_json != excluded.meta_json)
  OR accounts.label != ${NEXT_LABEL_SQL}`;

/**
 * Upserts an account row, upgrades stale UUID inbox labels, and provisions FTS5 partitions. A Slack
 * label that is the display name without its "(address)" ending was given by default, so it follows
 * the workspace. Any other label was chosen by the owner and stays.
 */
function writeAccount(db: DatabaseSync, input: UpsertAccountFields): number {
  const prev = sqlGet<{ readonly label: string }>(
    db,
    `SELECT label FROM accounts WHERE id = ?`,
    input.id,
  );
  const initialEnabled =
    input.enabled &&
    (input.id === OWN_NOTES_ACCOUNT_ID ||
      isPlaceholderAccount(input.id) ||
      !isSourceSwitchedOff(db, input.source));
  db.prepare(
    `INSERT INTO accounts(id, source, display_name, label, address, is_personal, freshness, enabled, meta_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       display_name = excluded.display_name,
       address = excluded.address,
       label = ${NEXT_LABEL_SQL},
       freshness = excluded.freshness,
       meta_json = CASE
         WHEN excluded.meta_json != '{}' THEN excluded.meta_json
         ELSE accounts.meta_json
       END
     WHERE ${HAS_NEW_FIELDS_SQL}`,
  ).run(
    input.id,
    input.source,
    input.displayName,
    input.label,
    input.address,
    input.isPersonal ? 1 : 0,
    input.freshness,
    initialEnabled ? 1 : 0,
    input.metaJson ?? "{}",
  );
  const updated = sqlGet<{ readonly seq: number; readonly label: string }>(
    db,
    `SELECT seq, label FROM accounts WHERE id = ?`,
    input.id,
  );
  if (updated === undefined) {
    throw new Error(`Account upsert failed for ${input.id}`);
  }
  if (prev !== undefined && prev.label !== updated.label) {
    db.prepare(
      `UPDATE inbox_items SET account_label = ? WHERE account_id = ? AND account_label = ?`,
    ).run(updated.label, input.id, prev.label);
  }
  ensureAccountPartitions(db, updated.seq);
  return updated.seq;
}

/** Adds or updates an account with its search tables. When that fails, nothing of it is left. */
export function upsertAccountRecord(
  db: DatabaseSync,
  seqByAccount: Map<string, number>,
  input: UpsertAccountFields,
): number {
  db.exec("SAVEPOINT upsert_account");
  try {
    const seq = writeAccount(db, input);
    db.exec("RELEASE upsert_account");
    seqByAccount.set(input.id, seq);
    return seq;
  } catch (error) {
    try {
      if (db.isTransaction) db.exec("ROLLBACK TO upsert_account; RELEASE upsert_account");
    } catch {
      throw error;
    }
    throw error;
  }
}
