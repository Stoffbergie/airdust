import {
  change,
  focusTextBox,
  insertWritten,
  linkSelection,
  readActiveFormats,
  selectionIn,
  selectRange,
} from "./writtenEditing.ts";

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
  const isOnOneLine = between.cloneContents().querySelector("br, div, li, blockquote") === null;
  return isOnOneLine && between.toString() === "";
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

export function readLinkText(box: HTMLElement | null, link: HTMLAnchorElement): string {
  return box?.contains(link) === true ? rangeOfLink(box, link).toString() : "";
}

/** Selects letters of a range, counted from its start. */
function selectLetters(box: HTMLElement, range: Range, start: number, end: number): void {
  const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  const selected = range.cloneRange();
  let passed = 0;
  while (walker.nextNode()) {
    const { currentNode: node } = walker;
    if (!range.intersectsNode(node)) continue;
    const { length } = node.textContent ?? "";
    if (start >= passed && start <= passed + length) selected.setStart(node, start - passed);
    if (end > passed && end <= passed + length) selected.setEnd(node, end - passed);
    passed += length;
  }
  if (end === start) selected.collapse(true);
  selectRange(selected);
}

function countSame(one: string, other: string, limit: number): number {
  let count = 0;
  while (count < limit && one[count] === other[count]) count += 1;
  return count;
}

/** Writes only the letters that differ, so that the others keep their formatting. */
function changeLinkText(box: HTMLElement, range: Range, text: string, href: string): void {
  const before = range.toString();
  const shortest = Math.min(before.length, text.length);
  const start = countSame(before, text, shortest);
  const reversed = [before, text].map((words) => [...words].toReversed().join(""));
  const kept = countSame(reversed[0] ?? "", reversed[1] ?? "", shortest - start);
  selectLetters(box, range, start, before.length - kept);
  const written = text.slice(start, text.length - kept);
  if (written === "") {
    change("delete");
    return;
  }
  const formats = readActiveFormats(box);
  const span = {
    text: written,
    href,
    bold: formats.includes("bold"),
    italic: formats.includes("italic"),
    underline: formats.includes("underline"),
  };
  insertWritten(box, [{ kind: "text", spans: [span] }]);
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
  const isOtherText = range.toString() !== next.text;
  selectRange(range);
  if (link.getAttribute("href") !== next.href) {
    linkSelection(next.href);
  }
  const linked = selectionIn(box);
  if (isOtherText && linked !== undefined) {
    changeLinkText(box, linked.cloneRange(), next.text, next.href);
  }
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
