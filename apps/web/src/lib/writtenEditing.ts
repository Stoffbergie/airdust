import type { WrittenText } from "@airdust/contracts";

import { findFocusedTextBox } from "./textBoxFocus.ts";
import { isFilledSpan, writtenToHtml } from "./writtenDom.ts";

export type TextFormat = "bold" | "italic" | "underline" | "list";

const COMMANDS: Record<TextFormat, string> = {
  bold: "bold",
  italic: "italic",
  underline: "underline",
  list: "insertUnorderedList",
};

export const TEXT_FORMATS = Object.keys(COMMANDS) as ReadonlyArray<TextFormat>;

/**
 * Changes the text box the way typing does. No other way of changing it can be undone with the undo
 * key, and every browser keeps this one for that reason.
 */
function change(command: string, value?: string): boolean {
  return document.execCommand(command, false, value);
}

/** What is selected in a text box, or where the cursor is. */
export function selectionIn(box: HTMLElement): Range | undefined {
  const selection = window.getSelection();
  const range = selection?.rangeCount ? selection.getRangeAt(0) : undefined;
  return range !== undefined && box.contains(range.commonAncestorContainer) ? range : undefined;
}

/** Puts the cursor behind the last letter. */
export function moveCursorToEnd(box: HTMLElement): void {
  const selection = window.getSelection();
  selection?.selectAllChildren(box);
  selection?.collapseToEnd();
}

/** Whether the next letter would come behind the last one. */
export function isCursorAtEnd(box: HTMLElement | null): boolean {
  const range = box === null ? undefined : selectionIn(box);
  if (box === null || range?.collapsed !== true) return false;
  const behind = document.createRange();
  behind.selectNodeContents(box);
  behind.setStart(range.endContainer, range.endOffset);
  return behind.toString() === "";
}

function selectRange(range: Range): void {
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

/** Lets nothing be typed inside of a name, also not in one that Redo brought back. */
export function lockMentions(box: HTMLElement): void {
  for (const name of box.querySelectorAll<HTMLElement>("[data-mention]")) {
    name.contentEditable = "false";
  }
}

/** Puts the cursor behind a name that was clicked: nothing can be typed inside of it. */
export function leaveMention(box: HTMLElement): void {
  const node = selectionIn(box)?.commonAncestorContainer;
  const element = node instanceof Element ? node : node?.parentElement;
  const mention = element?.closest("[data-mention]");
  if (!(mention instanceof HTMLElement)) return;
  const behind = document.createRange();
  behind.setStartAfter(mention);
  selectRange(behind);
}

/**
 * Gives a text box the keyboard, with the cursor where it was or at the end of the text. One that
 * has it is left alone: selecting again would turn off a format chosen for what is typed next.
 */
function focusTextBox(box: HTMLElement | null): void {
  if (box === null || box === document.activeElement) return;
  const range = selectionIn(box)?.cloneRange();
  box.focus();
  if (range === undefined) moveCursorToEnd(box);
  else selectRange(range);
}

/** The formats the text at the cursor has. The line under a link does not count as one. */
export function readActiveFormats(box: HTMLElement | null): ReadonlyArray<TextFormat> {
  const range = box === null ? undefined : selectionIn(box);
  if (range === undefined) return [];
  const { startContainer: node } = range;
  const element = node instanceof Element ? node : node.parentElement;
  const isPlainLink =
    element !== null && element.closest("a") !== null && element.closest("u") === null;
  return TEXT_FORMATS.filter(
    (format) =>
      document.queryCommandState(COMMANDS[format]) && !(format === "underline" && isPlainLink),
  );
}

export function toggleFormat(box: HTMLElement | null, format: TextFormat): void {
  if (box === null) return;
  focusTextBox(box);
  change("styleWithCSS", "false");
  change(COMMANDS[format]);
}

/** Starts the next line, or the next entry of a list. */
export function insertLine(): void {
  change("insertParagraph");
}

/** Deletes the selected text through the browser editor so Undo restores it cleanly. */
export function deleteSelection(): void {
  change("delete");
}

function insertLines(count: number): void {
  for (let line = 0; line < count; line += 1) insertLine();
}

/** The box names the account whose own emoji show in it. */
function insertFilled(box: HTMLElement, written: WrittenText): void {
  const [only] = written;
  const isOneRun = written.length === 1 && only?.kind === "text" && only.spans.length === 1;
  const span = isOneRun ? only.spans[0] : undefined;
  if (span !== undefined && Object.keys(span).length === 1) {
    change("insertText", span.text);
  } else change("insertHTML", writtenToHtml(written, box.dataset["accountId"]));
}

/**
 * Puts a message where the cursor is, in place of what is selected. The browser drops or doubles
 * empty lines at its edges, so those are added the way the Enter key does.
 */
export function insertWritten(box: HTMLElement | null, written: WrittenText): void {
  if (box === null || written.length === 0) return;
  focusTextBox(box);
  const isFilled = ({ spans }: WrittenText[number]) => spans.some(isFilledSpan);
  const start = written.findIndex(isFilled);
  if (start === -1) {
    insertLines(written.length - 1);
    return;
  }
  const end = written.findLastIndex(isFilled) + 1;
  insertLines(start);
  insertFilled(box, written.slice(start, end));
  insertLines(written.length - end);
}

const LINES = "div, li";

/** The line the cursor is in. The first line of a box has no element until there is a second. */
function findLine(box: HTMLElement, { startContainer: node }: Range): Element {
  const element = node instanceof Element ? node : node.parentElement;
  return element?.closest(LINES) ?? box;
}

function hasNothingBefore(line: Element, cursor: Range): boolean {
  const before = document.createRange();
  before.setStart(line, 0);
  before.setEnd(cursor.startContainer, cursor.startOffset);
  return before.toString() === "" && before.cloneContents().querySelector("img") === null;
}

/** The line above an empty one, when there is nothing but pictures in it. */
function findPicturesAbove(box: HTMLElement, line: Element): Element | undefined {
  const above = line === box ? null : line.previousElementSibling;
  const isEmpty = line.textContent === "" && line.querySelector("img") === null;
  if (above === null || !isEmpty || above.textContent !== "") return undefined;
  return above.querySelector("img[data-file-id]") === null ? undefined : above;
}

/**
 * Puts pictures on a line of their own where the cursor is, or beside the ones right above it. The
 * cursor is under them after that.
 */
function insertPictures(box: HTMLElement, fileIds: ReadonlyArray<string>): void {
  if (fileIds.length === 0) return;
  focusTextBox(box);
  const cursor = selectionIn(box);
  if (cursor === undefined) return;
  const pictures: WrittenText = [
    { kind: "text", spans: fileIds.map((fileId) => ({ text: "", fileId })) },
  ];
  const html = writtenToHtml(pictures, undefined);
  const line = findLine(box, cursor);
  const above = cursor.collapsed ? findPicturesAbove(box, line) : undefined;
  if (above !== undefined) {
    window.getSelection()?.selectAllChildren(above);
    window.getSelection()?.collapseToEnd();
    change("insertHTML", html);
    window.getSelection()?.collapse(above.nextElementSibling, 0);
    return;
  }
  if (!cursor.collapsed) deleteSelection();
  if (!hasNothingBefore(line, selectionIn(box) ?? cursor)) insertLine();
  change("insertHTML", html);
  insertLine();
}

function isSamePlace(a: Range, b: Range): boolean {
  return (
    a.compareBoundaryPoints(Range.START_TO_START, b) === 0 &&
    a.compareBoundaryPoints(Range.END_TO_END, b) === 0
  );
}

/**
 * Puts pictures where they were pasted. When the person went on somewhere else meanwhile, the
 * cursor and the keyboard stay there. Other pictures that wait for the same place follow them.
 */
export function insertPicturesAt(
  box: HTMLElement,
  pictures: ReadonlyArray<{ readonly id: string }>,
  place: Range | undefined,
  waiting: ReadonlyArray<Range> = [],
): void {
  if (pictures.length === 0) return;
  const focused = findFocusedTextBox();
  const cursor = selectionIn(box)?.cloneRange();
  const hasMoved = place !== undefined && cursor !== undefined && !isSamePlace(place, cursor);
  if (hasMoved && box.contains(place.commonAncestorContainer)) selectRange(place);
  const following = place === undefined ? [] : waiting.filter((next) => isSamePlace(next, place));
  insertPictures(
    box,
    pictures.map(({ id }) => id),
  );
  const end = selectionIn(box);
  if (end !== undefined) {
    for (const next of following) next.setStart(end.startContainer, end.startOffset);
  }
  if (hasMoved) selectRange(cursor);
  focused?.focus();
}

/** Takes a picture out of a text, in a way that Undo brings back. */
export function removePicture(box: HTMLElement, picture: Element): void {
  box.focus();
  const range = document.createRange();
  range.selectNode(picture);
  selectRange(range);
  deleteSelection();
}

/** Makes the selected words a link, and leaves their formatting and lines as they are. */
export function linkSelection(href: string): void {
  change("createLink", href);
}

/** The link the cursor or the whole selection is in. */
export function linkAtCursor(box: HTMLElement | null): HTMLAnchorElement | undefined {
  const node = box === null ? undefined : selectionIn(box)?.commonAncestorContainer;
  const element = node instanceof Element ? node : node?.parentElement;
  const link = element?.closest("a");
  return link instanceof HTMLAnchorElement && box?.contains(link) === true ? link : undefined;
}

function selectLink(box: HTMLElement, link: HTMLAnchorElement): void {
  focusTextBox(box);
  window.getSelection()?.selectAllChildren(link);
}

/** Gives a link other words or another address, and keeps its formatting. */
export function changeLink(
  box: HTMLElement,
  link: HTMLAnchorElement,
  next: { readonly text: string; readonly href: string },
): void {
  selectLink(box, link);
  if (next.text === link.textContent) linkSelection(next.href);
  else {
    const formats = readActiveFormats(box);
    const span = {
      ...next,
      bold: formats.includes("bold"),
      italic: formats.includes("italic"),
      underline: formats.includes("underline"),
    };
    insertWritten(box, [{ kind: "text", spans: [span] }]);
  }
  window.getSelection()?.collapseToEnd();
}

/** Leaves the words of a link as plain text. */
export function removeLink(box: HTMLElement, link: HTMLAnchorElement): void {
  selectLink(box, link);
  change("unlink");
  window.getSelection()?.collapseToEnd();
}

/** Remembers the selected text, for a field that takes the keyboard for a while. */
export function keepSelection(box: HTMLElement | null): {
  readonly text: string;
  readonly restore: () => void;
} {
  const range = box === null ? undefined : selectionIn(box)?.cloneRange();
  const startNode = range?.startContainer;
  return {
    text: range?.toString() ?? "",
    restore: () => {
      focusTextBox(box);
      if (box === null || range === undefined) return;
      if (startNode !== undefined && !box.contains(startNode)) moveCursorToEnd(box);
      else selectRange(range);
    },
  };
}

/** Turns a dash typed at the start of a line into a list. */
export function startListAfterDash(box: HTMLElement): boolean {
  const range = selectionIn(box);
  const node = range?.startContainer;
  if (range?.collapsed !== true || !(node instanceof Text) || node.data !== "-") return false;
  const line = node.parentElement?.closest("div, li, blockquote");
  const isOwnLine = line === box || (line?.tagName === "DIV" && line.parentElement === box);
  if (!isOwnLine) return false;
  const before = range.cloneRange();
  before.setStart(line, 0);
  if (before.toString() !== "-" || before.cloneContents().querySelector("img") !== null) {
    return false;
  }
  change("delete");
  change("insertUnorderedList");
  return true;
}
