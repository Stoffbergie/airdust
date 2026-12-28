import { sqlAll } from "./queryRows.ts";
import type { StoreConnection } from "./StoreConnection.ts";

/** The tables a read used, each with how often it had changed by then. */
export type TableReads = ReadonlyMap<string, number>;

const NOT_COUNTED = Number.NaN;

/** Temporary tables that triggers write to, which hold nothing a read could give back. */
const BOOKKEEPING_TABLES = new Set(["table_changes", "changed_chats", "row_changes"]);

const MAX_ROW_CHANGES = 1_000;

/** Tables that also tell which rows changed, with the columns that say whose row it is. */
const ROW_KEYS = {
  items: ["id", "container_id"],
  containers: ["id", "id"],
  inbox_items: ["id", "channel_id"],
  local_triage_intent: ["inbox_id", "inbox_id"],
} as const;

/** A table of which every changed row is known, up to a number of changes. */
export type TrackedTable = keyof typeof ROW_KEYS;

/** The ids that changed rows of a table have or had, and those of the chats they are in. */
export interface ChangedRows {
  readonly ids: ReadonlyArray<string>;
  readonly chatIds: ReadonlyArray<string>;
}

const TRACKED_TABLES = Object.keys(ROW_KEYS);

/** Every tracked table has `MAX_ROW_CHANGES` places of its own, one table after the other. */
function findFirstPlace(name: string): number {
  return TRACKED_TABLES.indexOf(name) * MAX_ROW_CHANGES;
}

/** The places of the changes after one count, up to and including another. */
function listPlaces(name: string, after: number, until: number): ReadonlyArray<number> {
  const firstPlace = findFirstPlace(name);
  return Array.from(
    { length: until - after },
    (_, index) => firstPlace + ((after + 1 + index) % MAX_ROW_CHANGES),
  );
}

/** SQL that notes which row changed, in the place of the change that was `MAX_ROW_CHANGES` ago. */
function buildRowNoteSql(name: string, change: string): string {
  const keys = Object.entries(ROW_KEYS).find(([table]) => table === name)?.[1];
  if (keys === undefined) return "";
  const [oldId, oldChatId] = keys.map((key) => (change === "INSERT" ? "NULL" : `OLD.${key}`));
  const [id, chatId] = keys.map((key) => (change === "DELETE" ? "NULL" : `NEW.${key}`));
  return `UPDATE row_changes SET count = changed.count, old_id = ${String(oldId)},
      old_chat_id = ${String(oldChatId)}, id = ${String(id)}, chat_id = ${String(chatId)}
    FROM table_changes changed WHERE changed.name = '${name}'
      AND place = ${String(findFirstPlace(name))} + changed.count % ${String(MAX_ROW_CHANGES)};`;
}

/**
 * Counts every change to the tables of the store, however it is written, so something that was read
 * before can be used again for as long as it is true. The counts live in this connection, the only
 * one that writes to the store. Leaves out `_rowid_reset`, which is written between two search
 * entries: a trigger there has SQLite write the whole search index out every time.
 */
export class TableChanges {
  private readonly db: StoreConnection;
  private heldCounts: ReadonlyMap<string, number> | undefined;

  constructor(db: StoreConnection) {
    this.db = db;
    db.exec(`CREATE TEMP TABLE table_changes(name TEXT PRIMARY KEY, count INTEGER) WITHOUT ROWID`);
    db.exec(`CREATE TEMP TABLE row_changes(place INTEGER PRIMARY KEY, count INTEGER, old_id TEXT,
      old_chat_id TEXT, id TEXT, chat_id TEXT)`);
    db.exec(`WITH RECURSIVE places(place) AS (SELECT 0 UNION ALL SELECT place + 1 FROM places
        WHERE place + 1 < ${String(TRACKED_TABLES.length * MAX_ROW_CHANGES)})
      INSERT INTO row_changes(place) SELECT place FROM places`);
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
          BEGIN UPDATE table_changes SET count = count + 1 WHERE name = '${name}';
          ${buildRowNoteSql(name, change)} END`);
      }
    }
  }

  /**
   * Looks up what changed only once for several reads that belong together. A change in the middle
   * of them counts as one after them.
   */
  readTogether<T>(read: () => T): T {
    this.heldCounts = this.listCounts();
    try {
      return read();
    } finally {
      this.heldCounts = undefined;
    }
  }

  private listCounts(): ReadonlyMap<string, number> {
    if (this.heldCounts !== undefined) return this.heldCounts;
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

  /** Whether none of the tables changed since they were read, leaving out the `except` ones. */
  isUnchanged(reads: TableReads, except: ReadonlyArray<string> = []): boolean {
    const counts = this.listCounts();
    return [...reads].every(
      ([table, count]) => counts.get(table) === count || except.includes(table),
    );
  }

  /** Tells how often the tables of an earlier read have changed by now. */
  countAgain(reads: TableReads): TableReads {
    const counts = this.listCounts();
    return new Map([...reads.keys()].map((table) => [table, counts.get(table) ?? NOT_COUNTED]));
  }

  /**
   * Lists the rows of a table that changed since it was read, unless more did than are noted. None
   * matter of a table that was not read.
   */
  listChangedRows(reads: TableReads, table: TrackedTable): ChangedRows | undefined {
    const readAt = reads.get(table);
    const count = this.listCounts().get(table);
    if (readAt === undefined) return { ids: [], chatIds: [] };
    if (count === undefined || count < readAt || count - readAt > MAX_ROW_CHANGES) {
      return undefined;
    }
    const rows = sqlAll<
      Readonly<Record<"old_id" | "old_chat_id" | "id" | "chat_id", string | null>>
    >(
      this.db,
      `SELECT old_id, old_chat_id, id, chat_id FROM row_changes
       WHERE place IN (SELECT value FROM json_each(?)) AND count > ? AND count <= ?`,
      JSON.stringify(listPlaces(table, readAt, count)),
      readAt,
      count,
    );
    if (rows.length !== count - readAt) return undefined;
    const listKnown = (ids: ReadonlyArray<string | null>) => [
      ...new Set(ids.filter((id) => id !== null)),
    ];
    return {
      ids: listKnown(rows.flatMap((row) => [row.old_id, row.id])),
      chatIds: listKnown(rows.flatMap((row) => [row.old_chat_id, row.chat_id])),
    };
  }
}
