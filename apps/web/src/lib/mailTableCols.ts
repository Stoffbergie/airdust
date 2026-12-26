interface ColRun {
  readonly start: number;
  readonly end: number;
  readonly stack: ReadonlyArray<CSSStyleDeclaration>;
}

interface RowSpanRun {
  readonly start: number;
  readonly end: number;
  readonly remaining: number;
}

export interface TableColumns {
  readonly runs: ReadonlyArray<ColRun>;
  readonly cellColumns: ReadonlyMap<HTMLTableCellElement, number>;
  readonly hasPaintedCol: boolean;
}

const ROW_CONTAINERS = new Set(["TBODY", "THEAD", "TFOOT", "TR"]);
const MAX_SPAN_ATTR = 1_000;

function readSpan(element: HTMLElement): number {
  return Math.min(MAX_SPAN_ATTR, Math.max(1, Number(element.getAttribute("span")) || 1));
}

function hasColBackground(style: CSSStyleDeclaration): boolean {
  if (style.backgroundImage !== "none") return true;
  const bg = style.backgroundColor;
  return bg !== "" && bg !== "rgba(0, 0, 0, 0)" && bg !== "transparent";
}

function buildTableColRuns(view: Window, table: HTMLTableElement): ReadonlyArray<ColRun> {
  const runs: Array<ColRun> = [];
  let cursor = 0;
  const record = (span: number, stack: ReadonlyArray<CSSStyleDeclaration>) => {
    if (stack.some(hasColBackground)) runs.push({ start: cursor, end: cursor + span, stack });
    cursor += span;
  };
  for (const group of table.querySelectorAll<HTMLElement>(":scope > colgroup, :scope > col")) {
    const groupStyle = view.getComputedStyle(group);
    if (groupStyle.display === "none") continue;
    if (group.tagName === "COL") {
      record(readSpan(group), [groupStyle]);
      continue;
    }
    const visibleCols = [...group.querySelectorAll<HTMLElement>(":scope > col")]
      .map((col) => [col, view.getComputedStyle(col)] as const)
      .filter(([, style]) => style.display !== "none");
    if (visibleCols.length === 0) record(readSpan(group), [groupStyle]);
    else {
      for (const [col, colStyle] of visibleCols) {
        record(readSpan(col), [groupStyle, colStyle]);
      }
    }
  }
  return runs;
}

/** Finds the column style stack covering `col`, or `undefined` if none has a background. */
export function findColStyle(
  runs: ReadonlyArray<ColRun>,
  col: number,
): ReadonlyArray<CSSStyleDeclaration> | undefined {
  let low = 0;
  let high = runs.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const run = runs[mid];
    if (run === undefined) return undefined;
    if (col < run.start) high = mid - 1;
    else if (col >= run.end) low = mid + 1;
    else return run.stack;
  }
  return undefined;
}

function readCellRowSpan(cell: HTMLTableCellElement): number {
  return cell.rowSpan === 0 ? Number.POSITIVE_INFINITY : Math.max(1, cell.rowSpan);
}

function advancePastSpans(
  col: number,
  spans: ReadonlyArray<RowSpanRun>,
  startIdx: number,
): readonly [nextCol: number, nextIdx: number] {
  let cur = col;
  let idx = startIdx;
  while (idx < spans.length) {
    const span = spans[idx];
    if (span === undefined || span.start > cur) break;
    if (span.end > cur) cur = span.end;
    idx += 1;
  }
  return [cur, idx];
}

function stepActiveSpans(
  active: ReadonlyArray<RowSpanRun>,
  added: ReadonlyArray<RowSpanRun>,
): Array<RowSpanRun> {
  const next: Array<RowSpanRun> = [];
  for (const span of active) {
    if (!Number.isFinite(span.remaining)) next.push(span);
    else if (span.remaining > 1) next.push({ ...span, remaining: span.remaining - 1 });
  }
  for (const span of added) {
    if (!Number.isFinite(span.remaining)) next.push(span);
    else if (span.remaining > 1) next.push({ ...span, remaining: span.remaining - 1 });
  }
  if (added.length > 0) next.sort((a, b) => a.start - b.start);
  return next;
}

function mapTableCellColumns(
  view: Window,
  table: HTMLTableElement,
  maxCol: number,
): Map<HTMLTableCellElement, number> {
  const positions = new Map<HTMLTableCellElement, number>();
  let activeSpans: Array<RowSpanRun> = [];
  let currentGroup: Element | null = null;
  for (const row of table.rows) {
    if (view.getComputedStyle(row).display === "none") continue;
    if (row.parentElement !== currentGroup) {
      activeSpans = [];
      currentGroup = row.parentElement;
    }
    const added: Array<RowSpanRun> = [];
    let col = 0;
    let spanIdx = 0;
    for (const cell of row.cells) {
      if (view.getComputedStyle(cell).display === "none") continue;
      [col, spanIdx] = advancePastSpans(col, activeSpans, spanIdx);
      if (col >= maxCol) break;
      positions.set(cell, col);
      const colSpan = Math.max(1, cell.colSpan || 1);
      const rowSpan = readCellRowSpan(cell);
      if (rowSpan > 1) {
        added.push({ start: col, end: Math.min(col + colSpan, maxCol), remaining: rowSpan });
      }
      col += colSpan;
    }
    activeSpans = stepActiveSpans(activeSpans, added);
  }
  return positions;
}

/** Reads and caches `<col>` / `<colgroup>` styles and cell column indices for a table. */
export function readTableColumns(
  view: Window,
  table: HTMLTableElement,
  colCache: Map<HTMLTableElement, TableColumns>,
  isPaintedStyle: (style: CSSStyleDeclaration) => boolean,
): TableColumns {
  const cached = colCache.get(table);
  if (cached !== undefined) return cached;
  const runs = buildTableColRuns(view, table);
  const maxCol = runs.at(-1)?.end ?? 0;
  const entry: TableColumns = {
    runs,
    cellColumns: maxCol === 0 ? new Map() : mapTableCellColumns(view, table, maxCol),
    hasPaintedCol: runs.some(({ stack }) => stack.some((style) => isPaintedStyle(style))),
  };
  colCache.set(table, entry);
  return entry;
}

/** Whether a row or row group sits over a painted `<col>`/`<colgroup>` whose white must stay. */
export function isOverPaintedColumn(
  view: Window,
  element: HTMLElement,
  colCache: Map<HTMLTableElement, TableColumns>,
  isPaintedStyle: (style: CSSStyleDeclaration) => boolean,
): boolean {
  if (!ROW_CONTAINERS.has(element.tagName)) return false;
  const table = element.closest("table");
  return table !== null && readTableColumns(view, table, colCache, isPaintedStyle).hasPaintedCol;
}
