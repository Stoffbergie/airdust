import { sqlGet } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

const SHORT_ID = /^[a-z](\d{1,15})$/;

/** Finds the short id of something, or gives it the next one, which nothing else ever gets. */
export function shortenId({ db }: Pick<StoreDb, "db">, kind: string, id: string): string {
  const findSql = `SELECT number FROM agent_short_ids WHERE item_id = ?`;
  const known = sqlGet<{ readonly number: number }>(db, findSql, id);
  const number =
    known?.number ??
    Number(db.prepare(`INSERT INTO agent_short_ids(item_id) VALUES (?)`).run(id).lastInsertRowid);
  return `${kind.slice(0, 1)}${String(number)}`;
}

/** Gives what a short id stands for, and any other id as it is. */
export function resolveId({ db }: Pick<StoreDb, "db">, id: string): string {
  const number = SHORT_ID.exec(id)?.[1];
  if (number === undefined) return id;
  const sql = `SELECT item_id AS id FROM agent_short_ids WHERE number = ?`;
  return sqlGet<{ readonly id: string }>(db, sql, Number(number))?.id ?? id;
}
