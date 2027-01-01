// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import { StoreConnection } from "./StoreConnection.ts";

/** How often each table had changed, by its name. */
export type TableCounts = ReadonlyMap<string, number>;

interface KeptRead {
  readonly value: unknown;
  readonly counts: TableCounts;
  readonly goodUntilMs: number;
}

/** Temporary tables that triggers write to, which hold nothing a read could give back. */
export const BOOKKEEPING_TABLES: ReadonlySet<string> = new Set([
  "table_changes",
  "changed_chats",
  "row_changes",
]);

const keptByConnection = new WeakMap<DatabaseSync, Map<string, KeptRead>>();
const countReaders = new WeakMap<DatabaseSync, () => TableCounts>();

/**
 * Says how a connection finds out how often the tables had changed. What it reads after that has to
 * be as new as these counts, or newer.
 */
export function provideTableCounts(db: DatabaseSync, readCounts: () => TableCounts): void {
  countReaders.set(db, readCounts);
}

/**
 * Reads something from the store, or gives what was read before under this name while no table it
 * came from has changed since. Another write, such as the note of what an agent did, leaves it.
 */
export function readKept<T>(
  db: DatabaseSync,
  name: string,
  read: () => T,
  findGoodUntilMs: () => number = () => Infinity,
): T {
  const counts = countReaders.get(db)?.();
  if (!(db instanceof StoreConnection) || counts === undefined) return read();
  const keptReads = keptByConnection.get(db) ?? new Map<string, KeptRead>();
  keptByConnection.set(db, keptReads);
  const kept = keptReads.get(name);
  const isGood =
    kept !== undefined &&
    Date.now() < kept.goodUntilMs &&
    [...kept.counts].every(([table, count]) => counts.get(table) === count);
  if (isGood) {
    db.addTablesRead(kept.counts.keys());
    return kept.value as T;
  }
  const goodUntilMs = findGoodUntilMs();
  const { value, tables } = db.recordTables(read);
  const readCounts = new Map(
    [...tables]
      .filter((table) => !BOOKKEEPING_TABLES.has(table))
      .map((table) => [table, counts.get(table) ?? Number.NaN]),
  );
  keptReads.set(name, { value, counts: readCounts, goodUntilMs });
  return value;
}
