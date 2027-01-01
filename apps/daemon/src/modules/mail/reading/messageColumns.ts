import type { DatabaseSync } from "node:sqlite";

import { sqlAll } from "../../../store/queryRows.ts";

const messageColumns = new WeakMap<DatabaseSync, ReadonlySet<string>>();

function queryMessageColumns(db: DatabaseSync, schema: string | null): ReadonlySet<string> {
  const sql = `SELECT name FROM pragma_table_info('messages', ?)`;
  return new Set(sqlAll<{ readonly name: string }>(db, sql, schema).map(({ name }) => name));
}

/**
 * Lists the columns Apple Mail's messages have. They stay the same for as long as its index is
 * open, but not when it is attached to another one, as that can be a newer index each time.
 */
function readMessageColumns(db: DatabaseSync): ReadonlySet<string> {
  const known = messageColumns.get(db) ?? queryMessageColumns(db, "main");
  if (known.size === 0) return queryMessageColumns(db, null);
  messageColumns.set(db, known);
  return known;
}

/** SQL for a column of a message `m` that not every version of Apple Mail has. */
export function columnOrElse(db: DatabaseSync, name: string, missing: string): string {
  return readMessageColumns(db).has(name) ? `coalesce(m.${name}, ${missing})` : missing;
}
