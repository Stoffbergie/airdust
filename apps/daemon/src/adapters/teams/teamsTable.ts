import type { DefaultTreeAdapterMap } from "parse5";

type ChildNode = DefaultTreeAdapterMap["childNode"];
type Element = DefaultTreeAdapterMap["element"];

const CELL_TAGS = new Set(["td", "th"]);
const ROW_GROUPS = new Set(["thead", "tbody", "tfoot"]);
const MAX_COLUMN_SPAN = 100;
/** Far deeper than anyone writes, and far from what would exhaust the stack. */
export const MAX_DEPTH = 200;

function listElements(nodes: ReadonlyArray<ChildNode>): ReadonlyArray<Element> {
  return nodes.filter((node): node is Element => "tagName" in node);
}

function hasTableInside(element: Element, depth = 0): boolean {
  if (depth > MAX_DEPTH) return false;
  return listElements(element.childNodes).some(
    (child) => child.tagName === "table" || hasTableInside(child, depth + 1),
  );
}

function readAttribute(element: Element, name: string): string | undefined {
  return element.attrs.find((attribute) => attribute.name === name)?.value;
}

function readSpan(cell: Element, name: "colspan" | "rowspan"): number {
  const value = readAttribute(cell, name);
  if (name === "rowspan" && value === "0") return Infinity;
  return Math.max(Number(value) || 1, 1);
}

/** Lists the cells of some rows, with nothing where a wide or a tall one goes on. */
function listCells(rowGroup: Element): ReadonlyArray<ReadonlyArray<Element | undefined>> {
  /** How many more rows the tall cell in each column goes on for. */
  const rowsLeft: Array<number> = [];
  const rows = listElements(rowGroup.childNodes).filter((row) => row.tagName === "tr");
  return rows.map((row) => {
    const cells: Array<Element | undefined> = [];
    const passTallCells = () => {
      for (let left = rowsLeft[cells.length] ?? 0; left > 0; left = rowsLeft[cells.length] ?? 0) {
        rowsLeft[cells.length] = left - 1;
        cells.push(undefined);
      }
    };
    for (const cell of listElements(row.childNodes)) {
      if (!CELL_TAGS.has(cell.tagName)) continue;
      passTallCells();
      const columns = Math.min(readSpan(cell, "colspan"), MAX_COLUMN_SPAN);
      for (let column = 0; column < columns; column += 1) {
        rowsLeft[cells.length] = readSpan(cell, "rowspan") - 1;
        cells.push(column === 0 ? cell : undefined);
      }
    }
    passTallCells();
    return cells;
  });
}

/**
 * Lists the cells of a table by row. Nothing for one that only places things on a page: with a
 * single column that has no header, with another table in it, or when it says so.
 */
export function listTableCells(
  table: Element,
): ReadonlyArray<ReadonlyArray<Element | undefined>> | undefined {
  const isLayout = ["presentation", "none"].includes(readAttribute(table, "role") ?? "");
  if (isLayout || hasTableInside(table)) return undefined;
  const rows = listElements(table.childNodes)
    .filter((child) => ROW_GROUPS.has(child.tagName))
    .flatMap(listCells);
  const isTable = rows.some((cells) => cells.length > 1 || cells[0]?.tagName === "th");
  return isTable ? rows : undefined;
}
