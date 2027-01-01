import type { DatabaseSync } from "node:sqlite";

import { isPlaceholderAccount } from "@airdust/shared/accounts/accountKey";

import { sqlGet } from "../../../store/queryRows.ts";
import { dropAccountPartitions, ensureAccountPartitions } from "../../../store/schema.ts";
import { OWN_NOTES_ACCOUNT_ID } from "../../notes/store/OwnNotes.ts";

const SWITCHABLE_SOURCES = new Set([
  "mail",
  "calendar",
  "notes",
  "reminders",
  "teams",
  "slack",
  "whatsapp",
]);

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

const INSERT_ACCOUNT_SQL = `INSERT INTO accounts(display_name, label, address, freshness, meta_json, id, source, is_personal, enabled)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`;

const NEXT_LABEL_SQL = `CASE
  WHEN accounts.label = '' OR accounts.label = accounts.address OR accounts.label = accounts.display_name
    OR (accounts.source = 'slack' AND accounts.display_name = accounts.label || ' (' || accounts.address || ')')
    THEN new.label
  ELSE accounts.label
END`;

/**
 * Leaves an account alone that is stored like this already, as it is in most passes. One that is
 * read for the first time is always written, so that its message count goes on.
 */
const UPDATE_ACCOUNT_SQL = `UPDATE accounts SET
    display_name = new.display_name,
    address = new.address,
    label = ${NEXT_LABEL_SQL},
    freshness = new.freshness,
    meta_json = CASE WHEN new.meta_json != '{}' THEN new.meta_json ELSE accounts.meta_json END
  FROM (SELECT ? AS display_name, ? AS label, ? AS address, ? AS freshness, ? AS meta_json) AS new
  WHERE accounts.id = ? AND (
    accounts.display_name != new.display_name OR accounts.address != new.address
    OR accounts.freshness != new.freshness
    OR (new.freshness = 'unavailable' AND accounts.id NOT LIKE '%:detected')
    OR (new.meta_json != '{}' AND accounts.meta_json != new.meta_json)
    OR accounts.label != ${NEXT_LABEL_SQL}
  )`;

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
  const newFields = [
    input.displayName,
    input.label,
    input.address,
    input.freshness,
    input.metaJson ?? "{}",
    input.id,
  ];
  if (prev === undefined) {
    const initialEnabled =
      input.enabled &&
      (input.id === OWN_NOTES_ACCOUNT_ID ||
        isPlaceholderAccount(input.id) ||
        !isSourceSwitchedOff(db, input.source));
    db.prepare(INSERT_ACCOUNT_SQL).run(
      ...newFields,
      input.source,
      input.isPersonal ? 1 : 0,
      initialEnabled ? 1 : 0,
    );
  } else db.prepare(UPDATE_ACCOUNT_SQL).run(...newFields);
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

/** Removes an account with its search tables. Nothing else may belong to it. */
export function removeAccountRecord(
  db: DatabaseSync,
  seqByAccount: Map<string, number>,
  accountId: string,
): void {
  const seq = seqByAccount.get(accountId);
  if (seq !== undefined) dropAccountPartitions(db, seq);
  seqByAccount.delete(accountId);
  db.prepare(`DELETE FROM accounts WHERE id = ?`).run(accountId);
}
