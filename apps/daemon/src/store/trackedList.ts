import type { ChangedRows, TableChanges, TableReads, TrackedTable } from "./TableChanges.ts";

/** A row that can be found again after it changed. */
export interface ListRow {
  readonly id: string;
}

/** What changed since a list was read, for each table of which it knows the changed rows. */
export type ChangesByTable = Readonly<Record<string, ChangedRows>>;

/** A list that can be read a few rows at a time, sorted by one place for each row. */
export interface TrackedList<Row extends ListRow, Part> {
  /** Makes the part of the snapshot from the rows. */
  readonly show: (rows: ReadonlyArray<Row>) => Part;
  readonly tables: ReadonlyArray<TrackedTable>;
  /** The rows that changes can have touched, or `undefined` when only a full read can tell. */
  readonly findTouched: (changes: ChangesByTable) => ReadonlyArray<string> | undefined;
  /** Reads the rows with certain ids, or all of them. */
  readonly readRows: (ids?: ReadonlyArray<string>) => ReadonlyArray<Row>;
  /** The highest number is first in the list. With a text, a row that moves needs a full read. */
  readonly readPlace: (row: Row) => number | string;
}

function listChanges(
  changes: TableChanges,
  reads: TableReads,
  tables: ReadonlyArray<TrackedTable>,
): ChangesByTable | undefined {
  const byTable: Record<string, ChangedRows> = {};
  for (const table of tables) {
    const changed = changes.listChangedRows(reads, table);
    if (changed === undefined) return undefined;
    byTable[table] = changed;
  }
  return byTable;
}

/** Puts a row in its place, unless another row has the same one and the order is not certain. */
function insertRow<Row extends ListRow>(
  rows: Array<Row>,
  row: Row,
  readPlace: TrackedList<Row, unknown>["readPlace"],
): boolean {
  const place = readPlace(row);
  if (typeof place === "string") return false;
  const next = rows.findIndex((other) => Number(readPlace(other)) <= place);
  if (next === -1) {
    rows.push(row);
    return true;
  }
  if (readPlace(rows[next] ?? row) === place) return false;
  rows.splice(next, 0, row);
  return true;
}

/**
 * Brings a list up to date by reading only the rows that changes can have touched. Returns
 * `undefined` when that cannot give exactly what a full read does.
 */
export function refreshList<Row extends ListRow>(
  before: ReadonlyArray<Row>,
  list: TrackedList<Row, unknown>,
  since: { readonly changes: TableChanges; readonly reads: TableReads },
): ReadonlyArray<Row> | undefined {
  const changes = listChanges(since.changes, since.reads, list.tables);
  const touched = changes && list.findTouched(changes);
  if (touched === undefined) return undefined;
  if (touched.length === 0) return before;
  const readAgain = list.readRows(touched);
  const fresh = new Map(readAgain.map((row) => [row.id, row]));
  if (fresh.size !== readAgain.length) return undefined;
  const touchedIds = new Set(touched);
  const rows: Array<Row> = [];
  for (const row of before) {
    const next = touchedIds.has(row.id) ? fresh.get(row.id) : row;
    if (next === undefined || list.readPlace(next) !== list.readPlace(row)) continue;
    rows.push(next);
    fresh.delete(row.id);
  }
  const isPlaced = [...fresh.values()].every((row) => insertRow(rows, row, list.readPlace));
  return isPlaced ? rows : undefined;
}
