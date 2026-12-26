// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeFS from "node:fs";
import { DatabaseSync } from "node:sqlite";
import * as NodeURL from "node:url";

import { sqlAll, sqlGet } from "../../store/queryRows.ts";
import { foldText } from "../../store/searchText.ts";
import { BACKGROUND_LOCK_WAIT_MS, subjectPrefixOf } from "./envelopeReader.ts";

const MAX_TEXT_LENGTH = 2000;
const INDEX_BATCH_SIZE = 2000;
const SETTLE_TIME_MS = 2000;
const TEXT_TABLES = {
  subjects: "subject",
  summaries: "summary",
  addresses: "concat_ws(' ', comment, address)",
};

let wordIndex: DatabaseSync | undefined;
let indexedVersion: string | undefined;
let comparedAt = 0;
let comparedStamp: string | undefined;

/**
 * Opens the word index over the texts of Apple Mail. It lives in memory only, next to a copy of
 * each text that shows which ones changed. Folded text is words and single spaces, which is how the
 * `ascii` tokenizer splits it.
 */
function openWordIndex(): DatabaseSync {
  if (wordIndex !== undefined) return wordIndex;
  const db = new DatabaseSync(":memory:", { timeout: BACKGROUND_LOCK_WAIT_MS });
  db.function("fold", (text) => foldText(String(text)));
  db.exec("CREATE TABLE prefixes (text TEXT PRIMARY KEY)");
  for (const table of Object.keys(TEXT_TABLES)) {
    db.exec(`
      CREATE TABLE known_${table} (id INTEGER PRIMARY KEY, text TEXT);
      CREATE VIRTUAL TABLE words_${table} USING fts5(
        text, content = '', contentless_delete = 1, tokenize = 'ascii')`);
  }
  wordIndex = db;
  return db;
}

/**
 * Tells apart the states of Apple Mail's index, with its write-ahead log. A settled version is
 * empty while the last write is recent: SQLite writes a change to the log before others can read
 * it, so what is read now may still be the old text.
 */
function readIndexStamp(indexPath: string): {
  readonly stamp: string;
  readonly settledVersion: string | undefined;
} {
  const files = [indexPath, `${indexPath}-wal`].map((file) =>
    NodeFS.statSync(file, { bigint: true, throwIfNoEntry: false }),
  );
  const lastWriteMs = Math.max(...files.map((stats) => Number(stats?.mtimeMs ?? 0)));
  const stamp = files
    .map((stats) => `${String(stats?.ino)}:${String(stats?.size)}:${String(stats?.mtimeNs)}`)
    .join(" ");
  const settledVersion = Date.now() - lastWriteMs < SETTLE_TIME_MS ? undefined : stamp;
  return { stamp, settledVersion };
}

/**
 * Changes the word index. `run` would also read the last row number, and those of full-text tables
 * can be too large for a JavaScript number.
 */
function writeIndex(db: DatabaseSync, sql: string, ids: ReadonlyArray<number>): void {
  sqlAll(db, sql, JSON.stringify(ids));
}

function countRows(db: DatabaseSync, table: string): number {
  return (
    sqlGet<{ readonly count: number }>(db, `SELECT count(*) AS count FROM ${table}`)?.count ?? 0
  );
}

/** Brings the word index in line with every text that Mail added, changed or removed. */
function indexChangedTexts(db: DatabaseSync): void {
  for (const [table, text] of Object.entries(TEXT_TABLES)) {
    const changed = sqlAll<{ readonly id: number }>(
      db,
      `SELECT t.ROWID AS id FROM mail.${table} t LEFT JOIN known_${table} known ON known.id = t.ROWID
       WHERE known.id IS NULL OR known.text IS NOT ${text}`,
    );
    for (let start = 0; start < changed.length; start += INDEX_BATCH_SIZE) {
      const ids = changed.slice(start, start + INDEX_BATCH_SIZE).map(({ id }) => id);
      writeIndex(
        db,
        `REPLACE INTO known_${table} SELECT ROWID, ${text} FROM mail.${table}
         WHERE ROWID IN (SELECT value FROM json_each(?))`,
        ids,
      );
      writeIndex(
        db,
        `REPLACE INTO words_${table} (rowid, text)
         SELECT id, fold(substr(coalesce(text, ''), 1, ${String(MAX_TEXT_LENGTH)}))
         FROM known_${table} WHERE id IN (SELECT value FROM json_each(?))`,
        ids,
      );
    }
    if (countRows(db, `known_${table}`) > countRows(db, `mail.${table}`)) {
      const removed = `SELECT id FROM known_${table} WHERE id NOT IN (SELECT ROWID FROM mail.${table})`;
      db.exec(`DELETE FROM words_${table} WHERE rowid IN (${removed})`);
      db.exec(`DELETE FROM known_${table} WHERE id IN (${removed})`);
    }
  }
  db.exec(`INSERT OR IGNORE INTO prefixes SELECT DISTINCT ${subjectPrefixOf(db)} FROM messages m`);
}

/** Frees the word index, for when there is no Apple Mail to search. */
export function dropMailWordIndex(): void {
  wordIndex?.close();
  wordIndex = undefined;
  indexedVersion = undefined;
  comparedAt = 0;
  comparedStamp = undefined;
}

/**
 * Reads Apple Mail's index, opened read-only, next to a word index of its texts that is up to date
 * with it: `words_subjects`, `words_summaries` and `words_addresses` by row number, and the
 * `prefixes` that subjects have. Mail writes its index all the time, so a caller that reads more
 * than once can tell since when a comparison is new enough, as a moment of `performance.now()`.
 */
export function withMailWordIndex<T>(
  indexPath: string,
  read: (db: DatabaseSync) => T,
  newEnoughSince = Number.POSITIVE_INFINITY,
): T {
  const db = openWordIndex();
  const { stamp, settledVersion } = readIndexStamp(indexPath);
  const isNewEnough = comparedAt >= newEnoughSince && stamp === comparedStamp;
  const version = isNewEnough ? indexedVersion : settledVersion;
  const isUnchanged = isNewEnough || (version !== undefined && version === indexedVersion);
  const startedAt = performance.now();
  sqlAll(db, "ATTACH ? AS mail", `${NodeURL.pathToFileURL(indexPath).href}?mode=ro`);
  try {
    db.exec("BEGIN");
    if (!isUnchanged) indexChangedTexts(db);
    const result = read(db);
    db.exec("COMMIT");
    indexedVersion = version;
    if (!isNewEnough) {
      comparedAt = startedAt;
      comparedStamp = stamp;
    }
    return result;
  } finally {
    if (db.isTransaction) db.exec("ROLLBACK");
    db.exec("DETACH mail");
  }
}
