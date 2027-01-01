// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeFS from "node:fs";
import { DatabaseSync } from "node:sqlite";
import * as NodeURL from "node:url";

import { sqlAll, sqlGet } from "../../../store/queryRows.ts";
import { tightenSqliteFilePermissions } from "../../../store/sqliteFilePermissions.ts";
import { foldText } from "../../search/searchText.ts";
import { BACKGROUND_LOCK_WAIT_MS, subjectPrefixOf } from "../sync/envelopeReader.ts";

/** How much of a text is in the index. */
export const MAX_TEXT_LENGTH = 2000;
const INDEX_BATCH_SIZE = 2000;
const SETTLE_TIME_MS = 2000;
/** How many of the newest texts are compared each time, also as Mail gives free numbers out again. */
const NEWEST_COMPARED = 500;
/** How often all texts are compared, as Mail seldom changes one it had before. */
const COMPARE_ALL_MS = 5 * 60_000;
const IN_MEMORY = ":memory:";
const SQLITE_READONLY = 8;
const SQLITE_IOERR = 10;
const SQLITE_CORRUPT = 11;
const SQLITE_FULL = 13;
const SQLITE_NOTADB = 26;
const DAMAGED_FILE_CODES = new Set([SQLITE_CORRUPT, SQLITE_NOTADB]);
const UNWRITABLE_FILE_CODES = new Set([SQLITE_READONLY, SQLITE_IOERR, SQLITE_FULL]);
const TEXT_TABLES = {
  subjects: "subject",
  summaries: "summary",
  addresses: "concat_ws(' ', comment, address)",
};

/** Goes up when the tables or the way texts are folded change, so that a kept index is made anew. */
const WORD_INDEX_VERSION = 2;
/** Has the same tables, but none for the text inside mail, so that only those are added. */
const VERSION_WITHOUT_MAIL_TEXT = 1;

let wordIndexFile: string | undefined;
let canUseFile = true;
let wordIndex: DatabaseSync | undefined;
let indexedVersion: string | undefined;
let comparedAt = 0;
let comparedStamp: string | undefined;
let comparedAllAt = Number.NEGATIVE_INFINITY;
/** The version of Mail's index in which all texts were compared, or nothing if it was in use. */
let comparedAllVersion: string | undefined;
let comparisonCount = 0;

/** Keeps the word index in a file, so that the next start only has to index what changed. */
export function keepMailWordIndexIn(file: string): void {
  wordIndexFile = file;
}

function removeWordIndexFile(): void {
  if (wordIndexFile === undefined) return;
  for (const suffix of ["", "-wal", "-shm"]) {
    NodeFS.rmSync(`${wordIndexFile}${suffix}`, { force: true });
  }
}

function readWordIndexVersion(db: DatabaseSync): number | undefined {
  return sqlGet<{ readonly user_version: number }>(db, "PRAGMA user_version")?.user_version;
}

function createWordTables(db: DatabaseSync): void {
  db.exec("BEGIN; CREATE TABLE prefixes (text TEXT PRIMARY KEY)");
  for (const table of Object.keys(TEXT_TABLES)) {
    db.exec(`
      CREATE TABLE known_${table} (id INTEGER PRIMARY KEY, text TEXT);
      CREATE VIRTUAL TABLE words_${table} USING fts5(
        text, content = '', contentless_delete = 1, tokenize = 'ascii')`);
  }
  db.exec(`PRAGMA user_version = ${String(VERSION_WITHOUT_MAIL_TEXT)}; COMMIT`);
  addMailTextTables(db);
}

/** Adds the words inside mail by message number, and which message each number was when read. */
function addMailTextTables(db: DatabaseSync): void {
  db.exec(`
    BEGIN;
    CREATE TABLE known_texts (
      id INTEGER PRIMARY KEY, global_id INTEGER, received_at INTEGER, summary INTEGER,
      failed_reads INTEGER, retry_at INTEGER);
    CREATE VIRTUAL TABLE words_texts USING fts5(
      text, content = '', contentless_delete = 1, tokenize = 'ascii');
    PRAGMA user_version = ${String(WORD_INDEX_VERSION)};
    COMMIT`);
}

/** Opens the kept word index, or nothing when it is damaged or from another version. */
function openKeptIndex(file: string): DatabaseSync | undefined {
  if (!NodeFS.existsSync(file)) return undefined;
  const db = new DatabaseSync(file, { timeout: BACKGROUND_LOCK_WAIT_MS });
  try {
    const version = readWordIndexVersion(db);
    if (version === VERSION_WITHOUT_MAIL_TEXT) addMailTextTables(db);
    if (version === VERSION_WITHOUT_MAIL_TEXT || version === WORD_INDEX_VERSION) return db;
  } catch {}
  db.close();
  return undefined;
}

function createKeptIndex(file: string): DatabaseSync {
  removeWordIndexFile();
  const db = new DatabaseSync(file, { timeout: BACKGROUND_LOCK_WAIT_MS });
  try {
    db.exec("PRAGMA journal_mode = WAL");
    tightenSqliteFilePermissions(file);
    createWordTables(db);
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function openFileOrMemory(): DatabaseSync {
  if (wordIndexFile !== undefined && canUseFile) {
    try {
      return openKeptIndex(wordIndexFile) ?? createKeptIndex(wordIndexFile);
    } catch {
      canUseFile = false;
    }
  }
  const db = new DatabaseSync(IN_MEMORY, { timeout: BACKGROUND_LOCK_WAIT_MS });
  createWordTables(db);
  return db;
}

/**
 * Opens the word index over the texts of Apple Mail, next to a copy of each text that shows which
 * ones changed. Folded text is words and single spaces, which is how the `ascii` tokenizer splits
 * it. Without a file that can be used, it is made in memory.
 */
function openWordIndex(): DatabaseSync {
  if (wordIndex !== undefined) return wordIndex;
  const db = openFileOrMemory();
  db.function("fold", (text) => foldText(String(text)));
  db.exec("PRAGMA synchronous = NORMAL; PRAGMA journal_size_limit = 0");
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
export function writeIndex(db: DatabaseSync, sql: string, rows: ReadonlyArray<unknown>): void {
  sqlAll(db, sql, JSON.stringify(rows));
}

function countRows(db: DatabaseSync, table: string): number {
  return (
    sqlGet<{ readonly count: number }>(db, `SELECT count(*) AS count FROM ${table}`)?.count ?? 0
  );
}

type TextTable = keyof typeof TEXT_TABLES;

/** Brings the word index in line with the texts that Mail added or changed since a row number. */
function indexChangedTexts(db: DatabaseSync, table: TextTable, firstId: number): void {
  const text = TEXT_TABLES[table];
  const changed = sqlAll<{ readonly id: number }>(
    db,
    `SELECT t.ROWID AS id FROM mail.${table} t LEFT JOIN known_${table} known ON known.id = t.ROWID
     WHERE t.ROWID >= ? AND (known.id IS NULL OR known.text IS NOT ${text})`,
    firstId,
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
}

/** Takes the texts out of the word index that Mail removed. */
function removeGoneTexts(db: DatabaseSync, table: TextTable): void {
  if (countRows(db, `known_${table}`) <= countRows(db, `mail.${table}`)) return;
  const removed = `SELECT id FROM known_${table} WHERE id NOT IN (SELECT ROWID FROM mail.${table})`;
  db.exec(`DELETE FROM words_${table} WHERE rowid IN (${removed})`);
  db.exec(`DELETE FROM known_${table} WHERE id IN (${removed})`);
}

function findFirstOfNewest(db: DatabaseSync, table: string, id: string): number {
  const newest = sqlGet<{ readonly id: number | null }>(
    db,
    `SELECT max(${id}) AS id FROM ${table}`,
  );
  return (newest?.id ?? 0) - NEWEST_COMPARED;
}

/** Brings the word index in line with Apple Mail: with all of its texts, or with the newest. */
function compareTexts(db: DatabaseSync, { isWhole }: { readonly isWhole: boolean }): void {
  comparisonCount += 1;
  for (const table of ["subjects", "summaries", "addresses"] as const) {
    indexChangedTexts(db, table, isWhole ? 0 : findFirstOfNewest(db, `known_${table}`, "id"));
    if (isWhole) removeGoneTexts(db, table);
  }
  const firstId = isWhole ? 0 : findFirstOfNewest(db, "messages", "ROWID");
  db.exec(`INSERT OR IGNORE INTO prefixes SELECT DISTINCT ${subjectPrefixOf(db)} FROM messages m
    WHERE m.ROWID >= ${String(firstId)}`);
}

/** How often the word index was compared with a changed Apple Mail, to notice that it did. */
export function countMailComparisons(): number {
  return comparisonCount;
}

/** Whether the word index is in its file. In memory it would take too much with the text of mail. */
export function isMailWordIndexKept(): boolean {
  return wordIndexFile !== undefined && canUseFile;
}

function closeWordIndex(): void {
  wordIndex?.close();
  wordIndex = undefined;
  indexedVersion = undefined;
  comparedAt = 0;
  comparedStamp = undefined;
  comparedAllAt = Number.NEGATIVE_INFINITY;
  comparedAllVersion = undefined;
}

/**
 * Removes the word index, for when there is no Apple Mail to search. Its file goes too when the
 * index is in memory by now. Throws while the file cannot be removed.
 */
export function dropMailWordIndex(): void {
  closeWordIndex();
  removeWordIndexFile();
}

/** Whether to compare every text again, which is not needed while Mail wrote nothing since. */
function isWholeComparisonDue(settledVersion: string | undefined, nowMs: number): boolean {
  const isCompared = comparedAllVersion !== undefined && comparedAllVersion === settledVersion;
  return !isCompared && nowMs - comparedAllAt > COMPARE_ALL_MS;
}

function readWithWordIndex<T>(
  indexPath: string,
  read: (db: DatabaseSync) => T,
  newEnoughSince: number,
): T {
  const db = openWordIndex();
  const { stamp, settledVersion } = readIndexStamp(indexPath);
  const isNewEnough = comparedAt >= newEnoughSince && stamp === comparedStamp;
  const version = isNewEnough ? indexedVersion : settledVersion;
  const isUnchanged = isNewEnough || (version !== undefined && version === indexedVersion);
  const startedAt = performance.now();
  const isWhole = !isNewEnough && isWholeComparisonDue(settledVersion, startedAt);
  sqlAll(db, "ATTACH ? AS mail", `${NodeURL.pathToFileURL(indexPath).href}?mode=ro`);
  try {
    db.exec("BEGIN");
    if (isWhole || !isUnchanged) compareTexts(db, { isWhole });
    const result = read(db);
    db.exec("COMMIT");
    indexedVersion = version;
    if (!isNewEnough) {
      comparedAt = startedAt;
      comparedStamp = stamp;
    }
    if (isWhole) {
      comparedAllAt = startedAt;
      comparedAllVersion = version;
    }
    return result;
  } finally {
    if (db.isTransaction) db.exec("ROLLBACK");
    db.exec("DETACH mail");
  }
}

function hasSqliteCode(error: unknown, codes: ReadonlySet<number>): boolean {
  const code = error instanceof Error && "errcode" in error ? Number(error.errcode) : 0;
  return codes.has(code & 0xff);
}

/**
 * Reads Apple Mail's index, opened read-only, next to a word index of its texts that is up to date
 * with it: `words_subjects`, `words_summaries` and `words_addresses` by row number, the `prefixes`
 * that subjects have, and in `words_texts` the text of the mail that was read so far. Mail writes
 * its index all the time, so a caller that reads more than once can tell since when a comparison is
 * new enough, as a moment of `performance.now()`. A damaged word index is removed, so the next call
 * makes a new one. One that can no longer be written, as on a full disk, is made again in memory.
 */
export function withMailWordIndex<T>(
  indexPath: string,
  read: (db: DatabaseSync) => T,
  newEnoughSince = Number.POSITIVE_INFINITY,
): T {
  try {
    return readWithWordIndex(indexPath, read, newEnoughSince);
  } catch (error) {
    const isUnwritable =
      wordIndexFile !== undefined && canUseFile && hasSqliteCode(error, UNWRITABLE_FILE_CODES);
    if (!isUnwritable && !hasSqliteCode(error, DAMAGED_FILE_CODES)) throw error;
    closeWordIndex();
    try {
      removeWordIndexFile();
    } catch {
      canUseFile = false;
    }
    if (!isUnwritable) throw error;
    canUseFile = false;
    return readWithWordIndex(indexPath, read, newEnoughSince);
  }
}
