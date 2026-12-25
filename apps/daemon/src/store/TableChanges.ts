import { constants, type DatabaseSync, type StatementSync } from "node:sqlite";

import { sqlAll } from "./queryRows.ts";

/** The tables a read used, each with how often it had changed by then. */
export type TableReads = ReadonlyMap<string, number>;

const NOT_COUNTED = Number.NaN;

/**
 * Counts every change to the tables of the store, however it is written, so something that was read
 * before can be used again for as long as it is true. The counts live in this connection, the only
 * one that writes to the store.
 */
export class TableChanges {
  private readonly readCounts: StatementSync;
  private tablesRead = new Set<string>();

  constructor(db: DatabaseSync) {
    db.exec(`CREATE TEMP TABLE table_changes(name TEXT PRIMARY KEY, count INTEGER) WITHOUT ROWID`);
    const tables = sqlAll<{ readonly name: string }>(
      db,
      `SELECT name FROM pragma_table_list
       WHERE schema = 'main' AND type = 'table' AND name NOT LIKE 'sqlite_%'`,
    );
    for (const { name } of tables) {
      db.exec(`INSERT INTO table_changes VALUES ('${name}', 0)`);
      for (const change of ["INSERT", "UPDATE", "DELETE"]) {
        db.exec(`CREATE TEMP TRIGGER count_${change}_${name} AFTER ${change} ON main.${name}
          BEGIN UPDATE table_changes SET count = count + 1 WHERE name = '${name}'; END`);
      }
    }
    this.readCounts = db.prepare(`SELECT name, count FROM table_changes`);
    db.setAuthorizer((action, table) => {
      if (action === constants.SQLITE_READ && table !== null) this.tablesRead.add(table);
      return constants.SQLITE_OK;
    });
  }

  private listCounts(): ReadonlyMap<unknown, unknown> {
    return new Map(this.readCounts.all().map((row) => [row["name"], row["count"]]));
  }

  /** Reads from the store and tells which tables that took. */
  record<T>(read: () => T): { readonly value: T; readonly reads: TableReads } {
    this.tablesRead = new Set();
    const value = read();
    const counts = this.listCounts();
    const reads = [...this.tablesRead].map((table) => {
      const count = counts.get(table);
      return [table, typeof count === "number" ? count : NOT_COUNTED] as const;
    });
    return { value, reads: new Map(reads) };
  }

  /** Whether none of the tables changed since they were read. */
  isUnchanged(reads: TableReads): boolean {
    const counts = this.listCounts();
    return [...reads].every(([table, count]) => counts.get(table) === count);
  }
}
