interface HoverRows {
  /** Finds the rows of the list. */
  readonly rows: string;
  /** For a menu, where the arrow keys move the same highlight as the pointer. */
  readonly followsFocus: boolean;
}

function showAt(mark: HTMLElement, list: HTMLElement, row: HTMLElement): void {
  let top = 0;
  let left = 0;
  let part: Element | null = row;
  while (part instanceof HTMLElement && part !== list) {
    top += part.offsetTop;
    left += part.offsetLeft;
    part = part.offsetParent;
  }
  mark.style.left = `${String(left)}px`;
  mark.style.right = `${String(list.clientWidth - left - row.offsetWidth)}px`;
  mark.style.height = `${String(row.offsetHeight)}px`;
  mark.style.transform = `translateY(${String(top)}px)`;
  mark.toggleAttribute("data-danger", row.hasAttribute("data-danger"));
  mark.toggleAttribute("data-shown", true);
}

/**
 * Keeps one highlight behind the row under the pointer. It glides when the pointer goes to another
 * row, and is there at once when the list moves under a still pointer or a key was pressed.
 */
export function followHover(mark: HTMLElement, { rows, followsFocus }: HoverRows): () => void {
  const list = mark.parentElement;
  if (list === null) return () => undefined;
  let lit: HTMLElement | null = null;
  let point: { readonly x: number; readonly y: number } | undefined;

  const findRow = (target: EventTarget | null) => {
    const row = target instanceof Element ? target.closest<HTMLElement>(rows) : null;
    return row !== null && list.contains(row) ? row : null;
  };
  const light = (row: HTMLElement | null, isGliding: boolean) => {
    lit = row;
    mark.toggleAttribute("data-still", !isGliding);
    if (lit === null) mark.removeAttribute("data-shown");
    else showAt(mark, list, lit);
  };
  const onMove = (event: PointerEvent) => {
    point = { x: event.clientX, y: event.clientY };
    const row = findRow(event.target);
    if (row !== lit && (row !== null || !followsFocus)) light(row, true);
  };
  const onOver = (event: PointerEvent) => {
    const isStill = point === undefined || (event.clientX === point.x && event.clientY === point.y);
    if (isStill && !followsFocus) light(findRow(event.target), false);
  };
  const onFocus = (event: FocusEvent) => {
    const row = findRow(event.target);
    if (followsFocus && row !== lit) light(row, false);
  };
  const onRowsChange = () => {
    if (lit === null || point === undefined) return;
    light(followsFocus ? lit : findRow(document.elementFromPoint(point.x, point.y)), false);
  };
  const onLeave = () => light(null, true);

  const sizes = new ResizeObserver(onRowsChange);
  const watchSizes = () => {
    sizes.disconnect();
    for (const part of list.children) if (part !== mark) sizes.observe(part);
  };
  const changes = new MutationObserver(() => {
    watchSizes();
    onRowsChange();
  });
  watchSizes();
  changes.observe(list, { childList: true, subtree: true, attributeFilter: ["aria-current"] });
  list.addEventListener("pointermove", onMove, { capture: true, passive: true });
  list.addEventListener("pointerover", onOver);
  list.addEventListener("pointerleave", onLeave);
  list.addEventListener("focusin", onFocus);
  return () => {
    changes.disconnect();
    sizes.disconnect();
    list.removeEventListener("pointermove", onMove, { capture: true });
    list.removeEventListener("pointerover", onOver);
    list.removeEventListener("pointerleave", onLeave);
    list.removeEventListener("focusin", onFocus);
  };
}
