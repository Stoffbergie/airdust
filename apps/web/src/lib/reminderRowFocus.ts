import { flushSync } from "react-dom";

const TICK = `[role="checkbox"]`;
const TITLE = "[aria-current]";

/** What has focus in the list of reminders: the tick of a row or its title. */
export interface RowFocus {
  readonly rowId: string;
  readonly isTick: boolean;
}

function findRow(list: ParentNode, rowId: string): Element | null {
  return list.querySelector(`[data-row-id="${CSS.escape(rowId)}"]`);
}

export function readRowFocus(target: Element | null): RowFocus | undefined {
  const rowId = target?.closest<HTMLElement>("[data-row-id]")?.dataset["rowId"];
  return rowId === undefined ? undefined : { rowId, isTick: target?.matches(TICK) === true };
}

/** Focuses the tick or the title of a row, without scrolling to it. */
export function focusRow(list: ParentNode, { rowId, isTick }: RowFocus): HTMLElement | undefined {
  const part = findRow(list, rowId)?.querySelector<HTMLElement>(isTick ? TICK : TITLE);
  part?.focus({ preventScroll: true });
  return part ?? undefined;
}

export function showRow(list: ParentNode, rowId: string): void {
  findRow(list, rowId)?.scrollIntoView({ block: "nearest" });
}

/** Opens another row, scrolls to it, and takes along the focus of the row that was open. */
export function moveToRow(rowId: string, open: () => void): void {
  const focused = readRowFocus(document.activeElement);
  flushSync(open);
  if (focused !== undefined) focusRow(document, { ...focused, rowId });
  showRow(document, rowId);
}
