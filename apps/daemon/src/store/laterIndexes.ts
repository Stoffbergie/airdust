// @effect-diagnostics nodeBuiltinImport:off
import { DatabaseSync } from "node:sqlite";
import * as NodeTimersPromises from "node:timers/promises";

import { sqlGet } from "./queryRows.ts";

const ROWS_PER_READ = 5000;

/** Messages of the person with something in them that can be an emoji, and those they reacted to. */
export const MAY_USE_EMOJI_SQL = `(instr(reactions_json, '"meReacted":true') > 0
  OR ((flags_mask & 8) != 0 AND (snippet GLOB '*[^ -~]*' OR snippet GLOB '*:*:*')))`;

interface LaterIndex {
  readonly name: string;
  /** A number for which all columns of the index are read. */
  readonly readSql: string;
  readonly definitionSql: string;
}

/** Names a chat after who wrote in it without reading its messages. */
const SENDER_NAMES: LaterIndex = {
  name: "idx_items_senders",
  readSql: "length(container_id || sender_subject_id || sender_name) + created_at + flags_mask",
  definitionSql: "items(container_id, sender_subject_id, created_at, sender_name, flags_mask)",
};

/** Counts the emoji of an account without reading the messages that have none. */
const USED_EMOJI: LaterIndex = {
  name: "idx_items_used_emoji",
  readSql: "length(account_id || snippet || reactions_json) + created_at + flags_mask",
  definitionSql: `items(account_id, created_at DESC) WHERE ${MAY_USE_EMOJI_SQL}`,
};

const LATER_INDEXES = [SENDER_NAMES, USED_EMOJI];

function isMade(db: DatabaseSync, { name }: LaterIndex): boolean {
  return sqlGet(db, `SELECT 1 FROM sqlite_master WHERE name = ?`, name) !== undefined;
}

export function isSenderIndexMade(db: DatabaseSync): boolean {
  return isMade(db, SENDER_NAMES);
}

export function isUsedEmojiIndexMade(db: DatabaseSync): boolean {
  return isMade(db, USED_EMOJI);
}

/**
 * Reads what the indexes need, which takes longest after a start. The store is locked for others
 * only while an index is written, so that is kept short. Searches are answered in between.
 */
async function readIndexedColumns(
  db: DatabaseSync,
  indexes: ReadonlyArray<LaterIndex>,
): Promise<void> {
  const totals = indexes.map(({ readSql }) => `total(${readSql})`).join(", ");
  const readPart = db.prepare(`
    SELECT max(rowid) AS last, ${totals}
    FROM (SELECT rowid, * FROM items WHERE rowid > ? ORDER BY rowid LIMIT ${String(ROWS_PER_READ)})`);
  let last: unknown = 0;
  while (typeof last === "number") {
    last = readPart.get(last)?.["last"];
    await NodeTimersPromises.setImmediate();
  }
}

/**
 * Makes the indexes that would hold up a start. They only save time, so when making one fails, such
 * as on a full disk, the next start tries again.
 */
export async function ensureLaterIndexes(dbPath: string): Promise<void> {
  let db: DatabaseSync | undefined;
  try {
    const connection = new DatabaseSync(dbPath, { timeout: 2000 });
    db = connection;
    const missing = LATER_INDEXES.filter((index) => !isMade(connection, index));
    if (missing.length === 0) return;
    db.exec("PRAGMA synchronous = FULL; PRAGMA temp_store = MEMORY;");
    await readIndexedColumns(db, missing);
    for (const { name, definitionSql } of missing) {
      db.exec(`CREATE INDEX IF NOT EXISTS ${name} ON ${definitionSql}`);
      await NodeTimersPromises.setImmediate();
    }
  } catch (error) {
    process.stderr.write(`[airdustd] not every index was made: ${String(error)}\n`);
  } finally {
    db?.close();
  }
}
