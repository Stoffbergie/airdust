import type { PastedElement } from "./pastedHtml.ts";

const MOST_COLUMNS = 100;

function readPositiveSpan(raw: string | undefined, allowZero: boolean): number {
  if (raw === undefined) return 1;
  const value = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(value) || value < 0) return 1;
  if (value === 0) return allowZero ? 0 : 1;
  return value;
}

function collectSectionRows(section: PastedElement): Array<PastedElement> {
  return section.children.filter(
    (child): child is PastedElement => child.kind === "element" && child.tag === "TR",
  );
}

/** Collects row groups in HTML display order so `rowspan="0"` stops at its own group. */
function readRowGroups(table: PastedElement): Array<Array<PastedElement>> {
  const heads: Array<Array<PastedElement>> = [];
  const bodies: Array<Array<PastedElement>> = [];
  const foots: Array<Array<PastedElement>> = [];
  let loose: Array<PastedElement> = [];
  const flushLoose = () => {
    if (loose.length > 0) bodies.push(loose);
    loose = [];
  };
  for (const child of table.children) {
    if (child.kind !== "element") continue;
    if (child.tag === "TR") {
      loose.push(child);
      continue;
    }
    flushLoose();
    if (child.tag === "THEAD") heads.push(collectSectionRows(child));
    else if (child.tag === "TBODY") bodies.push(collectSectionRows(child));
    else if (child.tag === "TFOOT") foots.push(collectSectionRows(child));
  }
  flushLoose();
  return [...heads, ...bodies, ...foots].filter((group) => group.length > 0);
}

function readRowCells(row: PastedElement): Array<PastedElement> {
  return row.children.filter(
    (child): child is PastedElement =>
      child.kind === "element" && (child.tag === "TD" || child.tag === "TH"),
  );
}

function layOutGroup(
  rows: ReadonlyArray<PastedElement>,
): Array<Map<number, PastedElement | undefined>> {
  const grid = rows.map(() => new Map<number, PastedElement | undefined>());
  for (const [rowIndex, row] of rows.entries()) {
    let column = 0;
    for (const cell of readRowCells(row)) {
      while (grid[rowIndex]?.has(column) === true) column += 1;
      const rowSpan = readPositiveSpan(cell.attrs.get("rowspan"), true);
      const colSpan = readPositiveSpan(cell.attrs.get("colspan"), false);
      const lastRow = rowSpan === 0 ? rows.length : rowIndex + rowSpan;
      const endColumn = Math.min(column + colSpan, Math.max(column + 1, MOST_COLUMNS));
      for (const covered of grid.slice(rowIndex, lastRow)) {
        for (let place = column; place < endColumn; place += 1) covered.set(place, undefined);
      }
      grid[rowIndex]?.set(column, cell);
      column = endColumn;
    }
  }
  return grid;
}

/**
 * Lays out the cells of a table, each at the place it has on the page. A cell over several columns
 * or rows stands in the first, and the others are left empty.
 */
export function layOutTable(
  table: PastedElement,
): ReadonlyArray<ReadonlyArray<PastedElement | undefined>> {
  const grid = readRowGroups(table).flatMap(layOutGroup);
  let width = 0;
  for (const cells of grid) {
    for (const place of cells.keys()) {
      if (place + 1 > width) width = place + 1;
    }
  }
  return grid.map((cells) => Array.from({ length: width }, (_, column) => cells.get(column)));
}
