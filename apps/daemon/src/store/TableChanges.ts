import { sqlAll } from "./queryRows.ts";
import type { StoreConnection } from "./StoreConnection.ts";

/** The tables a read used, each with how often it had changed by then. */
export type TableReads = ReadonlyMap<string, number>;

const NOT_COUNTED = Number.NaN;

/** Temporary tables that triggers write to, which hold nothing a read could give back. */
const BOOKKEEPING_TABLES = new Set(["table_changes", "changed_chats"]);

/**
 * Counts every change to the tables of the store, however it is written, so something that was read
 * before can be used again for as long as it is true. The counts live in this connection, the only
 * one that writes to the store. Leaves out `_rowid_reset`, which is written between two search
 * entries: a trigger there has SQLite write the whole search index out every time.
 */
export class TableChanges {
  private readonly db: StoreConnection;

  constructor(db: StoreConnection) {
    this.db = db;
    db.exec(`CREATE TEMP TABLE table_changes(name TEXT PRIMARY KEY, count INTEGER) WITHOUT ROWID`);
    const tables = sqlAll<{ readonly name: string }>(
      db,
      `SELECT name FROM pragma_table_list
       WHERE schema = 'main' AND type = 'table' AND name NOT LIKE 'sqlite_%'
         AND name != '_rowid_reset'`,
    );
    for (const { name } of tables) {
      db.exec(`INSERT INTO table_changes VALUES ('${name}', 0)`);
      for (const change of ["INSERT", "UPDATE", "DELETE"]) {
        db.exec(`CREATE TEMP TRIGGER count_${change}_${name} AFTER ${change} ON main.${name}
          BEGIN UPDATE table_changes SET count = count + 1 WHERE name = '${name}'; END`);
      }
    }
  }

  private listCounts(): ReadonlyMap<string, number> {
    const rows = sqlAll<{ readonly name: string; readonly count: number }>(
      this.db,
      `SELECT name, count FROM table_changes`,
    );
    return new Map(rows.map((row) => [row.name, row.count]));
  }

  /** Reads from the store and tells which tables that took. */
  record<T>(read: () => T): { readonly value: T; readonly reads: TableReads } {
    this.db.takeTablesRead();
    const value = read();
    const tables = [...this.db.takeTablesRead()].filter((name) => !BOOKKEEPING_TABLES.has(name));
    const counts = this.listCounts();
    const reads = tables.map((table) => [table, counts.get(table) ?? NOT_COUNTED] as const);
    return { value, reads: new Map(reads) };
  }

  /** Whether none of the tables changed since they were read. */
  isUnchanged(reads: TableReads): boolean {
    const counts = this.listCounts();
    return [...reads].every(([table, count]) => counts.get(table) === count);
  }
}
