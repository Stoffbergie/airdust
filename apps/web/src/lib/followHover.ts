interface HoverRows {
  /** Finds the rows of the list. */
  readonly rows: string;
  /** For a menu, where the arrow keys move the same highlight as the pointer. */
  readonly followsFocus: boolean;
}

/** Where a row is in its list, without the part that a folding account still hides. */
function describePlace(list: HTMLElement, row: HTMLElement): string {
  let top = 0;
  let left = 0;
  let bottom = row.offsetHeight;
  let part: Element | null = row;
  while (part instanceof HTMLElement && part !== list) {
    bottom = Math.min(bottom, part.offsetHeight) + part.offsetTop;
    top += part.offsetTop;
    left += part.offsetLeft;
    part = part.offsetParent;
  }
  const right = list.clientWidth - left - row.offsetWidth;
  return `left: ${String(left)}px; right: ${String(right)}px; height: ${String(bottom - top)}px; transform: translateY(${String(top)}px);`;
}

/** Calls back when rows come, go, change size or become the open one. */
function watchRows(list: HTMLElement, mark: HTMLElement, onChange: () => void): () => void {
  const sizes = new ResizeObserver(onChange);
  const watchSizes = () => {
    sizes.disconnect();
    for (const part of list.children) if (part !== mark) sizes.observe(part);
  };
  const changes = new MutationObserver(() => {
    watchSizes();
    onChange();
  });
  watchSizes();
  changes.observe(list, { childList: true, subtree: true, attributeFilter: ["aria-current"] });
  return () => {
    changes.disconnect();
    sizes.disconnect();
  };
}

/**
 * Keeps one highlight behind the row under the pointer. It glides when the pointer goes to another
 * row, and is there at once when the list moves under a still pointer or a key was pressed.
 */
export function followHover(mark: HTMLElement, { rows, followsFocus }: HoverRows): () => void {
  const list = mark.parentElement;
  if (list === null) return () => undefined;
  let lit: HTMLElement | null = null;
  let place: string | undefined;
  /** Where the pointer is, or nothing when it is not over the list. */
  let point: { readonly x: number; readonly y: number } | undefined;

  const findRow = (target: EventTarget | null) => {
    const row = target instanceof Element ? target.closest<HTMLElement>(rows) : null;
    return row !== null && list.contains(row) ? row : null;
  };
  const light = (row: HTMLElement | null, isGliding: boolean) => {
    const next = row === null ? undefined : describePlace(list, row);
    lit = row;
    mark.toggleAttribute("data-shown", row !== null);
    if (next === place) return;
    place = next;
    mark.toggleAttribute("data-still", !isGliding);
    if (row === null || next === undefined) return;
    mark.style.cssText = next;
    mark.toggleAttribute("data-danger", row.hasAttribute("data-danger"));
  };
  const onMove = (event: PointerEvent) => {
    const isBack = point === undefined;
    point = { x: event.clientX, y: event.clientY };
    const row = findRow(event.target);
    if (row !== lit && (row !== null || !followsFocus)) light(row, !isBack);
  };
  const onOver = (event: PointerEvent) => {
    const isStill = point === undefined || (event.clientX === point.x && event.clientY === point.y);
    if (isStill && !followsFocus) light(findRow(event.target), false);
  };
  const onFocus = (event: FocusEvent) => {
    const row = findRow(event.type === "focusin" ? event.target : event.relatedTarget);
    if (followsFocus && row !== lit) light(row, row === null);
  };
  const onRowsChange = () => {
    if (followsFocus) light(list.contains(lit) ? lit : null, false);
    else if (point !== undefined)
      light(findRow(document.elementFromPoint(point.x, point.y)), false);
  };
  const onLeave = () => {
    point = undefined;
    light(null, true);
  };

  const stopWatching = watchRows(list, mark, onRowsChange);
  const listening = new AbortController();
  const { signal } = listening;
  list.addEventListener("pointermove", onMove, { capture: true, passive: true, signal });
  list.addEventListener("pointerover", onOver, { signal });
  list.addEventListener("pointerleave", onLeave, { signal });
  list.addEventListener("focusin", onFocus, { signal });
  list.addEventListener("focusout", onFocus, { signal });
  return () => {
    stopWatching();
    listening.abort();
  };
}
