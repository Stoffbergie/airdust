import type { DatabaseSync } from "node:sqlite";

import { sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";

const SHORT_ID = /^[a-z](\d{1,15})$/;
const HANDOVER = "handover\n";

/** The numbers that were given out but are not in the store yet. */
const unsavedNumbers = new WeakMap<DatabaseSync, Map<string, number>>();

function listUnsaved(db: DatabaseSync): Map<string, number> {
  const unsaved = unsavedNumbers.get(db) ?? new Map<string, number>();
  unsavedNumbers.set(db, unsaved);
  return unsaved;
}

function readLastNumber(db: DatabaseSync): number {
  const sql = `SELECT seq FROM sqlite_sequence WHERE name = 'agent_short_ids'`;
  return sqlGet<{ readonly seq: number }>(db, sql)?.seq ?? 0;
}

/**
 * Finds the short id of something, or gives it the next one, which nothing else ever gets. A new
 * one has to be saved with `saveShortIds` before anyone is told it, all of an answer together, as
 * each write waits for the disk.
 */
export function shortenId({ db }: Pick<StoreDb, "db">, kind: string, id: string): string {
  const findSql = `SELECT number FROM agent_short_ids WHERE item_id = ?`;
  const unsaved = listUnsaved(db);
  const known = unsaved.get(id) ?? sqlGet<{ readonly number: number }>(db, findSql, id)?.number;
  const number = known ?? readLastNumber(db) + unsaved.size + 1;
  if (known === undefined) unsaved.set(id, number);
  return `${kind.slice(0, 1)}${String(number)}`;
}

/** Saves the short ids that were given out since the last time. */
export function saveShortIds(store: Pick<StoreDb, "db" | "transaction">): void {
  const unsaved = listUnsaved(store.db);
  if (unsaved.size === 0) return;
  const sql = `INSERT INTO agent_short_ids(number, item_id) VALUES (?, ?)`;
  store.transaction(() => {
    for (const [id, number] of unsaved) store.db.prepare(sql).run(number, id);
  });
  unsaved.clear();
}

/** Gives what a short id stands for, and any other id as it is. */
export function resolveId({ db }: Pick<StoreDb, "db">, id: string): string {
  const number = Number(SHORT_ID.exec(id)?.[1]);
  if (Number.isNaN(number)) return id;
  const unsaved = [...listUnsaved(db)].find(([, given]) => given === number)?.[0];
  const sql = `SELECT item_id AS id FROM agent_short_ids WHERE number = ?`;
  return unsaved ?? sqlGet<{ readonly id: string }>(db, sql, number)?.id ?? id;
}

/** Gives one short id to what a person copied for an assistant, which no answer ever shows. */
export function shortenHandover(
  store: Pick<StoreDb, "db" | "transaction">,
  ids: ReadonlyArray<string>,
): string {
  const shortId = shortenId(store, "handover", `${HANDOVER}${ids.join("\n")}`);
  saveShortIds(store);
  return shortId;
}

/** Reads what a person copied for an assistant, or nothing when the id is of something else. */
export function readHandoverIds(id: string): ReadonlyArray<string> | undefined {
  return id.startsWith(HANDOVER) ? id.slice(HANDOVER.length).split("\n") : undefined;
}
