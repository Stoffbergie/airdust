import type { NoteBlock, NoteSpan } from "@airdust/contracts";

import { endOf, isWholeBlock, type NotePoint, type NoteSelection, startOf } from "./noteState.ts";
import { joinSpans, type SpanFormat } from "./spanEdits.ts";

const TAG_FORMATS: Readonly<Record<string, SpanFormat>> = {
  B: "bold",
  STRONG: "bold",
  I: "italic",
  EM: "italic",
  U: "underline",
  S: "strike",
  DEL: "strike",
  MARK: "highlight",
};

interface DomPlace {
  readonly node: Node;
  readonly offset: number;
}

function isTick(node: Node): boolean {
  return node instanceof HTMLElement && node.classList.contains("note-tick");
}

/** Reads how the words inside an element with this tag name look. */
export function readTagNameFormat(tagName: string): Partial<NoteSpan> {
  const format = TAG_FORMATS[tagName];
  return format === undefined ? {} : { [format]: true };
}

/** Reads how the words inside an element look. */
function readTagFormat(element: Element): Partial<NoteSpan> {
  return readTagNameFormat(element.tagName);
}

/** Reads the words of a line or cell back from the page after someone typed in it. */
export function readSpansFromPage(container: Element): Array<NoteSpan> {
  const spans: Array<NoteSpan> = [];
  const visit = (node: Node, format: Partial<NoteSpan>) => {
    if (node instanceof Text) spans.push({ ...format, text: node.data });
    if (!(node instanceof HTMLElement) || isTick(node)) return;
    if (node.tagName === "BR") spans.push({ text: "\n" });
    const href = node.tagName === "A" ? { href: node.title } : {};
    const childFormat = { ...format, ...readTagFormat(node), ...href };
    for (const child of node.childNodes) visit(child, childFormat);
  };
  for (const child of container.childNodes) visit(child, {});
  const last = spans.at(-1);
  if (container.lastChild instanceof HTMLBRElement && last !== undefined) spans.pop();
  return joinSpans(spans);
}

function lengthOf(node: Node): number {
  if (node instanceof Text) return node.length;
  if (isTick(node)) return 0;
  if (node instanceof HTMLBRElement) return 1;
  return [...node.childNodes].reduce((sum, child) => sum + lengthOf(child), 0);
}

/** Counts the characters of a line or cell that stand before a place on the page. */
function countBefore(container: Node, { node, offset }: DomPlace): number {
  let count = 0;
  let current = node;
  if (node instanceof Text) count = offset;
  else count = [...node.childNodes].slice(0, offset).reduce((sum, item) => sum + lengthOf(item), 0);
  while (current !== container && current.parentNode !== null) {
    for (let item = current.previousSibling; item !== null; item = item.previousSibling) {
      count += lengthOf(item);
    }
    current = current.parentNode;
  }
  return count;
}

/** Finds the place on the page after a number of characters of a line or cell. */
function findPlace(container: Node, offset: number): DomPlace {
  let left = offset;
  const texts = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let last: Text | undefined;
  for (let node = texts.nextNode(); node !== null; node = texts.nextNode()) {
    last = node as Text;
    if (left <= last.length) return { node: last, offset: left };
    left -= last.length;
  }
  if (last !== undefined) return { node: last, offset: last.length };
  const tick = [...container.childNodes].findIndex(isTick);
  return { node: container, offset: tick + 1 };
}

/** Finds the line of a note that something on the page is in. */
export function findLine(root: Element, node: Node): HTMLElement | undefined {
  let current: Node | null = node;
  while (current !== null && current.parentNode !== root) current = current.parentNode;
  return current instanceof HTMLElement ? current : undefined;
}

function readCell(line: Element, node: Node) {
  const element = node instanceof Element ? node : node.parentElement;
  const cell = element?.closest("td");
  if (!(cell instanceof HTMLTableCellElement) || !line.contains(cell)) return undefined;
  const row = cell.parentElement as HTMLTableRowElement;
  return { element: cell, place: { row: row.rowIndex, column: cell.cellIndex } };
}

/** Turns a place on the page into a place in the text. */
export function toNotePoint(
  root: Element,
  blocks: ReadonlyArray<NoteBlock>,
  place: DomPlace,
): NotePoint | undefined {
  if (place.node === root) {
    const above = blocks[place.offset - 1];
    if (above !== undefined && isWholeBlock(above)) return endOf(above);
    const block = blocks[place.offset];
    return block === undefined ? endOf(blocks.at(-1)!) : startOf(block);
  }
  const line = findLine(root, place.node);
  const block = blocks.find((candidate) => candidate.id === line?.dataset["id"]);
  if (line === undefined || block === undefined) return undefined;
  if (isWholeBlock(block)) return { blockId: block.id, offset: place.offset === 0 ? 0 : 1 };
  if (block.kind !== "table") return { blockId: block.id, offset: countBefore(line, place) };
  const cell = readCell(line, place.node);
  if (cell === undefined) return place.offset === 0 ? startOf(block) : endOf(block);
  return { blockId: block.id, cell: cell.place, offset: countBefore(cell.element, place) };
}

/** Finds the text that a key would replace or delete. */
export function readInputTarget(
  root: Element,
  blocks: ReadonlyArray<NoteBlock>,
  event: InputEvent,
): NoteSelection | undefined {
  const [range] = event.getTargetRanges();
  if (range === undefined) return undefined;
  const { startContainer, startOffset, endContainer, endOffset } = range;
  const anchor = toNotePoint(root, blocks, { node: startContainer, offset: startOffset });
  const focus = toNotePoint(root, blocks, { node: endContainer, offset: endOffset });
  return anchor === undefined || focus === undefined ? undefined : { anchor, focus };
}

/** Tells whether a place is in front of the tick of a line, where a caret can end up but not type. */
function isBeforeTick({ node, offset }: DomPlace): boolean {
  const next = node.childNodes[offset];
  return next !== undefined && isTick(next);
}

/** Finds the element that shows a line. */
function findLineById(root: Element, blockId: string): HTMLElement | null {
  return root.querySelector<HTMLElement>(`:scope > [data-id="${CSS.escape(blockId)}"]`);
}

function toDomPlace(root: Element, point: NotePoint): DomPlace | undefined {
  const line = findLineById(root, point.blockId);
  if (line === null) return undefined;
  if (line.tagName === "FIGURE") {
    return { node: line, offset: point.offset === 0 ? 0 : line.childNodes.length };
  }
  if (point.cell === undefined) return findPlace(line, point.offset);
  const row = (line as HTMLTableElement).rows[point.cell.row];
  const cell = row?.cells[point.cell.column];
  return cell === undefined ? undefined : findPlace(cell, point.offset);
}

/** Finds the element whose words change when someone types at a place. */
export function findTextHolder(root: Element, point: NotePoint): Element | undefined {
  const place = toDomPlace(root, point);
  if (place === undefined) return undefined;
  const line = findLine(root, place.node);
  if (line === undefined) return undefined;
  return point.cell === undefined ? line : readCell(line, place.node)?.element;
}

/** Finds the part of the page that shows a selection. */
export function findShownRange(root: Element, selection: NoteSelection): Range | undefined {
  const ends = [toDomPlace(root, selection.anchor), toDomPlace(root, selection.focus)];
  const [anchor, focus] = ends;
  if (anchor === undefined || focus === undefined) return undefined;
  const range = document.createRange();
  range.setStart(anchor.node, anchor.offset);
  const isForward = range.comparePoint(focus.node, focus.offset) >= 0;
  if (isForward) range.setEnd(focus.node, focus.offset);
  else range.setStart(focus.node, focus.offset);
  if (!isForward) range.setEnd(anchor.node, anchor.offset);
  return range;
}

/** Reads the current browser selection inside a note root, fixing a caret placed before a tick. */
export function readDomSelection(
  root: HTMLElement,
  blocks: ReadonlyArray<NoteBlock>,
): NoteSelection | undefined {
  const selected = document.getSelection();
  if (selected === null || selected.anchorNode === null || selected.focusNode === null) {
    return undefined;
  }
  if (!root.contains(selected.anchorNode) || !root.contains(selected.focusNode)) return undefined;
  const anchor = toNotePoint(root, blocks, {
    node: selected.anchorNode,
    offset: selected.anchorOffset,
  });
  const focus = toNotePoint(root, blocks, {
    node: selected.focusNode,
    offset: selected.focusOffset,
  });
  if (anchor === undefined || focus === undefined) return undefined;
  if (
    selected.isCollapsed &&
    isBeforeTick({ node: selected.focusNode, offset: selected.focusOffset })
  ) {
    showSelection(root, { anchor, focus });
  }
  return { anchor, focus };
}

/** Selects a part of the text on the page and brings it into view. */
export function showSelection(root: HTMLElement, { anchor, focus }: NoteSelection): void {
  const from = toDomPlace(root, anchor);
  const to = toDomPlace(root, focus);
  if (from === undefined || to === undefined) return;
  root.focus({ preventScroll: true });
  document.getSelection()?.setBaseAndExtent(from.node, from.offset, to.node, to.offset);
  const shown = to.node instanceof Element ? to.node : to.node.parentElement;
  shown?.scrollIntoView({ block: "nearest" });
}
