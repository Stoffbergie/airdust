import type { ChangedRows, TableChanges, TableReads, TrackedTable } from "./TableChanges.ts";

/** A row that can be found again after it changed. */
export interface ListRow {
  readonly id: string;
}

/** What changed since a list was read, for each table of which it knows the changed rows. */
export type ChangesByTable = Readonly<Record<string, ChangedRows>>;

/** Something that rows show and that is not in the store, such as who is there. */
export interface OutsideState {
  /** All of it as text. */
  readonly now: string;
  /** The rows that what changed since an earlier text can have touched. */
  readonly findTouched: (before: string) => ReadonlyArray<string>;
}

/** A list that can be read a few rows at a time, sorted by one place for each row. */
export interface TrackedList<Row extends ListRow, Part> {
  /** Makes the part of the snapshot from the rows. */
  readonly show: (rows: ReadonlyArray<Row>) => Part;
  readonly tables: ReadonlyArray<TrackedTable>;
  /** The rows that changes can have touched, or `undefined` when only a full read can tell. */
  readonly findTouched: (changes: ChangesByTable) => ReadonlyArray<string> | undefined;
  /** What rows show that is not in the store. */
  readonly outside?: OutsideState | undefined;
  /** Reads the rows with certain ids, or all of them. */
  readonly readRows: (ids?: ReadonlyArray<string>) => ReadonlyArray<Row>;
  /**
   * The highest number is first in the list. With a text, a row that moves needs a full read. With
   * nothing the order does not matter.
   */
  readonly readPlace: (row: Row) => number | string | undefined;
  /** Decides between rows with the same place, highest first. */
  readonly readTieBreak?: (row: Row) => number;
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

/** Whether a row that was read again stays where it was. */
function isPlacedAlike<Row extends ListRow>(
  next: Row,
  before: Row,
  { readPlace, readTieBreak }: TrackedList<Row, unknown>,
): boolean {
  return readPlace(next) === readPlace(before) && readTieBreak?.(next) === readTieBreak?.(before);
}

/** Puts a row in its place, unless another row has the same one and the order is not certain. */
function insertRow<Row extends ListRow>(
  rows: Array<Row>,
  row: Row,
  readPlace: TrackedList<Row, unknown>["readPlace"],
): boolean {
  const place = readPlace(row);
  if (typeof place === "string") return false;
  if (place === undefined) {
    rows.push(row);
    return true;
  }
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
  since: {
    readonly changes: TableChanges;
    readonly reads: TableReads;
    readonly outside: string | undefined;
  },
): ReadonlyArray<Row> | undefined {
  const changes = listChanges(since.changes, since.reads, list.tables);
  const touchedInStore = changes && list.findTouched(changes);
  if (touchedInStore === undefined) return undefined;
  const touchedOutside = list.outside?.findTouched(since.outside ?? "") ?? [];
  const touched = [...new Set([...touchedInStore, ...touchedOutside])];
  if (touched.length === 0) return before;
  const readAgain = list.readRows(touched);
  const fresh = new Map(readAgain.map((row) => [row.id, row]));
  if (fresh.size !== readAgain.length) return undefined;
  const touchedIds = new Set(touched);
  const rows: Array<Row> = [];
  for (const row of before) {
    if (!touchedIds.has(row.id)) {
      rows.push(row);
      continue;
    }
    const next = fresh.get(row.id);
    if (next === undefined || !isPlacedAlike(next, row, list)) continue;
    rows.push(next);
    fresh.delete(row.id);
  }
  const isPlaced = [...fresh.values()].every((row) => insertRow(rows, row, list.readPlace));
  return isPlaced ? rows : undefined;
}
