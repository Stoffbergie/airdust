import type { WrittenSpan } from "@airdust/contracts";

import { writtenToHtml } from "./writtenDom.ts";
import { change, hasNothingBefore, selectionIn, selectRange } from "./writtenEditing.ts";

/** Stands on both sides of a name while it is added, as the browser takes a bare one apart. */
const NAME_EDGE = "\u2060";

function removeNameEdges({ previousSibling: before, nextSibling: after }: HTMLElement): void {
  if (before instanceof Text && before.data.endsWith(NAME_EDGE)) {
    if (before.length === 1) before.remove();
    else before.deleteData(before.length - 1, 1);
  }
  if (after instanceof Text && after.data.startsWith(NAME_EDGE)) {
    if (after.length === 1) after.remove();
    else after.deleteData(0, 1);
  }
}

const BLOCKS = "div, li, ul, ol, blockquote";

/** Finds what is below a node that ends its own line: a line, or a list or quote with several. */
function findLineBelow(box: HTMLElement, last: Node): Element | undefined {
  let node = last;
  while (node.nextSibling === null && node.parentNode !== null && node.parentNode !== box) {
    node = node.parentNode;
  }
  const next = node.nextSibling;
  if (!(next instanceof Element) || !next.matches(BLOCKS)) return undefined;
  return next;
}

function findFirstLine(block: Element): Element {
  const { firstChild } = block;
  const isBlock = firstChild instanceof Element && firstChild.matches(BLOCKS);
  return isBlock ? findFirstLine(firstChild) : block;
}

/**
 * Lets nothing be typed inside of a name, also not in one that Redo brought back. One that ends its
 * line gets a line end, as the browser cannot put the cursor behind it without.
 */
export function lockMentions(box: HTMLElement): void {
  for (const name of box.querySelectorAll<HTMLElement>("[data-mention]")) {
    name.contentEditable = "false";
    removeNameEdges(name);
    if (findLineBelow(box, name) !== undefined) name.after(document.createElement("br"));
  }
}

function moveCursorBehind(node: Node): void {
  const behind = document.createRange();
  behind.setStartAfter(node);
  selectRange(behind);
}

/** Puts the cursor behind a name that was clicked or brought back: nothing can be typed in it. */
export function leaveMention(box: HTMLElement): void {
  const node = selectionIn(box)?.commonAncestorContainer;
  const element = node instanceof Element ? node : node?.parentElement;
  const mention = element?.closest("[data-mention]");
  if (mention instanceof HTMLElement) moveCursorBehind(mention);
}

/** Whether only the next line comes behind the selection, without a line end in between. */
function isRightBeforeBlock(box: HTMLElement, { endContainer, endOffset }: Range): boolean {
  if (!(endContainer instanceof Text) || endOffset < endContainer.length) return false;
  return findLineBelow(box, endContainer)?.matches(":not(li)") === true;
}

/** Puts a name in place of what is selected, with the cursor right behind it. */
export function insertName(box: HTMLElement, name: WrittenSpan): void {
  const selected = selectionIn(box);
  if (selected === undefined) return;
  const end = isRightBeforeBlock(box, selected) ? "<br>" : NAME_EDGE;
  change(
    "insertHTML",
    `${NAME_EDGE}${writtenToHtml([{ kind: "text", spans: [name] }], undefined)}${end}`,
  );
  const cursor = selectionIn(box);
  const added = [...box.querySelectorAll("[data-mention]")].findLast(
    (mention) => cursor?.comparePoint(mention, 0) === -1,
  );
  if (added !== undefined) moveCursorBehind(added);
}

/**
 * Joins the next line to a name that ends its line, for Backspace in front of that line and Delete
 * behind the name. The browser would take away the name or a letter. Tells whether it did.
 */
export function joinLineToName(box: HTMLElement, key: "Backspace" | "Delete"): boolean {
  const cursor = selectionIn(box);
  if (cursor?.collapsed !== true) return false;
  for (const name of box.querySelectorAll<HTMLElement>("[data-mention]")) {
    const lineEnd = name.nextSibling instanceof HTMLBRElement ? name.nextSibling : name;
    const below = findLineBelow(box, lineEnd);
    if (below === undefined) continue;
    const line = findFirstLine(below);
    const joined = document.createRange();
    joined.setStartAfter(name);
    const isBehindName = joined.compareBoundaryPoints(Range.START_TO_START, cursor) === 0;
    const isInFirstLine = cursor.comparePoint(line, line.childNodes.length) >= 0;
    const isAtLineStart =
      isInFirstLine && below.contains(cursor.startContainer) && hasNothingBefore(below, cursor);
    if (key === "Delete" ? !isBehindName : !isAtLineStart) continue;
    joined.setStartBefore(name);
    joined.setEnd(line, 0);
    selectRange(joined);
    change("delete");
    insertName(box, { text: name.textContent, mentionId: name.dataset["mention"] ?? "" });
    return true;
  }
  return false;
}
