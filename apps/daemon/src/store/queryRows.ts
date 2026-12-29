import type { DatabaseSync, SQLInputValue } from "node:sqlite";

/** Milliseconds in one UTC day. */
export const DAY_MS = 86_400_000;

const MINUTE_MS = 60_000;

/** When the next minute begins. */
export function nextMinuteMs(nowMs: number): number {
  return Math.floor(nowMs / MINUTE_MS) * MINUTE_MS + MINUTE_MS;
}

/** Executes a SQLite query returning all typed rows. */
export function sqlAll<T>(
  db: DatabaseSync,
  sql: string,
  ...params: ReadonlyArray<SQLInputValue>
): Array<T> {
  const rows: unknown = db.prepare(sql).all(...params);
  return rows as Array<T>;
}

/** Executes a SQLite query returning the first typed row or `undefined`. */
// oxlint-disable-next-line typescript/no-unnecessary-type-parameters
export function sqlGet<T>(
  db: DatabaseSync,
  sql: string,
  ...params: ReadonlyArray<SQLInputValue>
): T | undefined {
  const rows = sqlAll<T>(db, sql, ...params);
  return rows[0];
}

/** SQL that keeps only the rows with an id in a list, when there is one. Goes after a `WHERE`. */
export function filterByIds(
  column: string,
  ids: ReadonlyArray<string> | undefined,
): { readonly sql: string; readonly params: ReadonlyArray<string> } {
  if (ids === undefined) return { sql: "", params: [] };
  return {
    sql: `AND ${column} IN (SELECT value FROM json_each(?))`,
    params: [JSON.stringify(ids)],
  };
}

/** Whether a database has a table, as Apple's databases differ between versions of macOS. */
export function hasTable(db: DatabaseSync, name: string): boolean {
  return sqlGet(db, `SELECT 1 FROM pragma_table_info(?)`, name) !== undefined;
}

/** Formats a decimal hour (e.g. `13.5`) as `HH:MM`. */
export function formatHour(hour: number): string {
  const h = Math.floor(hour);
  const m = Math.round((hour - h) * 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** Formats a byte count into a short KB/MB label. */
export function formatBytesLabel(bytes: number): string {
  if (bytes >= 1_048_576) {
    return `${String(Number((bytes / 1_048_576).toFixed(1)))} MB`;
  }
  return `${String(Math.max(1, Math.round(bytes / 1024)))} KB`;
}

/** Safely parses a JSON column string with a typed fallback. */
export function parseJsonSafe<T>(raw: string | null | undefined, fallback: T): T {
  if (raw === null || raw === undefined || raw.length === 0) {
    return fallback;
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
