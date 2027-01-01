import { constants, DatabaseSync, type DatabaseSyncOptions, type StatementSync } from "node:sqlite";

const MAX_KEPT_STATEMENTS = 500;

/** SQLite names this as a table, but it only takes apart a value that came from elsewhere. */
const JSON_VALUES_TABLE = "json_each";

interface KeptStatement {
  readonly statement: StatementSync;
  readonly tables: ReadonlySet<string>;
}

/**
 * A connection that keeps its statements, because the same few hundred are used thousands of times
 * a minute. It also tells which tables were read.
 */
export class StoreConnection extends DatabaseSync {
  private readonly kept = new Map<string, KeptStatement>();
  private tablesRead = new Set<string>();

  constructor(path: string, options: DatabaseSyncOptions) {
    super(path, options);
    this.setAuthorizer((action, table) => {
      const isTableRead = action === constants.SQLITE_READ && table !== JSON_VALUES_TABLE;
      if (isTableRead && table !== null) this.tablesRead.add(table);
      return constants.SQLITE_OK;
    });
  }

  /** Returns the tables of all statements that were asked for since the last call. */
  takeTablesRead(): ReadonlySet<string> {
    const tables = this.tablesRead;
    this.tablesRead = new Set();
    return tables;
  }

  /** Counts tables as read, for something that was read from them before. */
  addTablesRead(tables: Iterable<string>): void {
    for (const table of tables) this.tablesRead.add(table);
  }

  /** Runs a read and tells which tables it took, also to a read that this is a part of. */
  recordTables<T>(read: () => T): { readonly value: T; readonly tables: ReadonlySet<string> } {
    const tablesBefore = this.takeTablesRead();
    try {
      const value = read();
      return { value, tables: this.tablesRead };
    } finally {
      this.tablesRead = new Set([...tablesBefore, ...this.tablesRead]);
    }
  }

  private compile(sql: string): KeptStatement {
    const tablesBefore = this.takeTablesRead();
    try {
      const statement = super.prepare(sql);
      return { statement, tables: this.tablesRead };
    } finally {
      this.tablesRead = new Set(tablesBefore);
    }
  }

  /** Compiles a statement, or returns the one from before with its settings put back. */
  override prepare(sql: string): StatementSync {
    const used = this.kept.get(sql) ?? this.compile(sql);
    this.kept.delete(sql);
    this.kept.set(sql, used);
    const [oldest] = this.kept.keys();
    if (this.kept.size > MAX_KEPT_STATEMENTS && oldest !== undefined) this.kept.delete(oldest);
    for (const table of used.tables) this.tablesRead.add(table);
    used.statement.setReadBigInts(false);
    return used.statement;
  }
}
