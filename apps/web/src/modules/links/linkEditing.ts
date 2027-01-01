import type { WrittenSpan } from "@airdust/contracts";

import {
  change,
  focusTextBox,
  insertWritten,
  linkSelection,
  selectionIn,
  selectRange,
} from "../writing/editor/writtenEditing.ts";

/** The link the cursor or the whole selection is in. */
export function linkAtCursor(box: HTMLElement | null): HTMLAnchorElement | undefined {
  const node = box === null ? undefined : selectionIn(box)?.commonAncestorContainer;
  const element = node instanceof Element ? node : node?.parentElement;
  const link = element?.closest("a");
  return link instanceof HTMLAnchorElement && box?.contains(link) === true ? link : undefined;
}

function isRightBehind(before: Element, after: Element): boolean {
  if (before.getAttribute("href") !== after.getAttribute("href")) return false;
  const between = document.createRange();
  between.setStartAfter(before);
  between.setEndBefore(after);
  const isUnbroken = between.cloneContents().querySelector("br, div, li, blockquote, img") === null;
  return isUnbroken && between.toString() === "";
}

/** The whole of a link. One with several formats stands in the text as a link for each of them. */
function rangeOfLink(box: HTMLElement, link: HTMLAnchorElement): Range {
  const links = [...box.querySelectorAll("a")];
  let first = links.indexOf(link);
  let last = first;
  while (first > 0 && isRightBehind(links[first - 1] ?? link, links[first] ?? link)) first -= 1;
  while (last < links.length - 1 && isRightBehind(links[last] ?? link, links[last + 1] ?? link)) {
    last += 1;
  }
  const range = document.createRange();
  range.selectNodeContents(links[last] ?? link);
  range.setStart(links[first] ?? link, 0);
  return range;
}

/** Whether all of what is selected is in a link, also when that has several formats. */
export function isSelectionInLink(box: HTMLElement, link: HTMLAnchorElement): boolean {
  const selected = selectionIn(box);
  if (selected === undefined || !box.contains(link)) return false;
  const range = rangeOfLink(box, link);
  const { startContainer, startOffset, endContainer, endOffset } = selected;
  return (
    range.isPointInRange(startContainer, startOffset) &&
    range.isPointInRange(endContainer, endOffset)
  );
}

export function readLinkText(box: HTMLElement | null, link: HTMLAnchorElement): string {
  return box?.contains(link) === true ? rangeOfLink(box, link).toString() : "";
}

type Format = Pick<WrittenSpan, "bold" | "italic" | "underline">;

function readFormat({ parentElement }: Node): Format {
  return {
    ...(parentElement?.closest("b, strong") && { bold: true }),
    ...(parentElement?.closest("i, em") && { italic: true }),
    ...(parentElement?.closest("u") && { underline: true }),
  };
}

function readLetters(box: HTMLElement, range: Range) {
  const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  const letters: Array<{ readonly letter: string; readonly format: Format }> = [];
  while (walker.nextNode()) {
    const { currentNode: node } = walker;
    if (!range.intersectsNode(node)) continue;
    const format = readFormat(node);
    for (const letter of node.textContent ?? "") letters.push({ letter, format });
  }
  return letters;
}

function countSame(one: ReadonlyArray<string>, other: ReadonlyArray<string>): number {
  const end = one.findIndex((letter, index) => letter !== other[index]);
  return end === -1 ? one.length : end;
}

/** Writes a link with other words. Letters that stay keep their format, new ones take a near one. */
function writeLinkText(box: HTMLElement, range: Range, text: string, href: string): void {
  const before = readLetters(box, range);
  const after = Array.from(text);
  const old = before.map(({ letter }) => letter);
  const start = countSame(old, after);
  const kept = countSame(old.slice(start).toReversed(), after.slice(start).toReversed());
  const replaced = before.length - kept > start ? before[start] : (before[start - 1] ?? before[0]);
  const spans: Array<WrittenSpan> = [];
  let lastFormat: Format | undefined;
  for (const [index, letter] of after.entries()) {
    const isBehind = index >= after.length - kept;
    const same = isBehind ? before[index - after.length + before.length] : before[index];
    const format = (index < start || isBehind ? same : replaced)?.format;
    const last = spans.at(-1);
    if (last !== undefined && format === lastFormat) {
      spans[spans.length - 1] = { ...last, text: last.text + letter };
    } else spans.push({ ...format, text: letter, href });
    lastFormat = format;
  }
  selectRange(range);
  insertWritten(box, [{ kind: "text", spans }]);
}

/** Gives a link other words or another address, and keeps its formatting. */
export function changeLink(
  box: HTMLElement,
  link: HTMLAnchorElement,
  next: { readonly text: string; readonly href: string },
): void {
  if (!box.contains(link)) return;
  focusTextBox(box);
  const range = rangeOfLink(box, link);
  if (range.toString() === next.text) {
    selectRange(range);
    linkSelection(next.href);
  } else writeLinkText(box, range, next.text, next.href);
  window.getSelection()?.collapseToEnd();
}

/** Leaves the words of a link as plain text. */
export function removeLink(box: HTMLElement, link: HTMLAnchorElement): void {
  if (!box.contains(link)) return;
  focusTextBox(box);
  selectRange(rangeOfLink(box, link));
  change("unlink");
  window.getSelection()?.collapseToEnd();
}
