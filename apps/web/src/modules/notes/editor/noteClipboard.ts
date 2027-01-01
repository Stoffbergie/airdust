import { isNoteBlocks, type NoteBlock, type NoteSpan } from "@airdust/contracts";
import { readItemLink } from "@airdust/shared/links/itemLink";
import { blocksToText, spansToText } from "@airdust/shared/notes/noteText";

import { parseSaved } from "../../writing/drafts/draftStorage.ts";
import { isItemSpan, withoutItemLinks } from "../insert/noteItemLinks.ts";
import { deleteSelected } from "../noteDeletion.ts";
import {
  createBlock,
  createNoteId,
  isCollapsed,
  isListKind,
  isTextLine,
  type NoteState,
} from "../noteState.ts";
import { createBlockElement } from "./noteBlocks.ts";
import { readReminderSpanId } from "./noteFormatting.ts";
import { linkSelected } from "./noteLook.ts";
import { readPastedPage } from "./notePaste.ts";
import { insertBlocks, takeSelected } from "./notePieces.ts";
import { fillWithSpans } from "./noteSpans.ts";
import { insertText } from "./noteTyping.ts";

const NOTE_TYPE = "application/x-airdust-note";
const LINK_PATTERN = /^https?:\/\/\S+$/i;

/**
 * Tracks the most recent cut payload so moving a line within the same note keeps its reminder
 * badge.
 */
const MAX_DELETED_REMINDERS = 200;
let lastCut: { readonly noteId: string; readonly payload: string } | undefined;
const deletedReminders = new Set<string>();

/** Marks a reminder as deleted so re-pasting an older cut cannot resurrect its badge. */
export function markReminderDeletedInClipboard(reminderId: string): void {
  deletedReminders.delete(reminderId);
  deletedReminders.add(reminderId);
  if (deletedReminders.size > MAX_DELETED_REMINDERS) {
    const oldest = deletedReminders.values().next().value;
    if (oldest !== undefined) deletedReminders.delete(oldest);
  }
}

/** Clears a reminder's deleted mark after Undo restores it. */
export function unmarkReminderDeletedInClipboard(reminderId: string): void {
  deletedReminders.delete(reminderId);
}

/** Gets the last list of any of these kinds in an element, or puts a new one there. */
function findList(parent: Element, tags: ReadonlyArray<"OL" | "UL">): Element {
  const last = parent.lastElementChild;
  if (last !== null && tags.some((tag) => tag === last.tagName)) return last;
  const [tag = "UL"] = tags;
  const added = document.createElement(tag);
  parent.append(added);
  return added;
}

/** Finds the list a line belongs in, inside the item above it when it is indented. */
function openList(root: Element, tag: "OL" | "UL", indent: number): Element {
  let parent = root;
  for (let depth = 0; depth < indent; depth += 1) {
    const list = findList(parent, ["UL", "OL"]);
    const item = list.lastElementChild;
    parent = item?.tagName === "LI" ? item : list;
  }
  return findList(parent, [tag]);
}

function createItem(block: NoteBlock): HTMLElement {
  const item = document.createElement("li");
  fillWithSpans(item, block.spans);
  if (block.kind === "check") item.prepend(block.isDone === true ? "☑ " : "☐ ");
  return item;
}

/** Writes lines as a page, with real lists, which other apps can read. */
function toHtml(blocks: ReadonlyArray<NoteBlock>): string {
  const root = document.createElement("div");
  for (const block of blocks) {
    if (isListKind(block.kind)) {
      const tag = block.kind === "number" ? "OL" : "UL";
      openList(root, tag, block.indent ?? 0).append(createItem(block));
      continue;
    }
    const element = createBlockElement("", { ...block, file: undefined }, 0);
    if (block.file !== undefined) element.textContent = block.file.name;
    root.append(element);
  }
  return root.innerHTML;
}

/** Puts lines on the clipboard: for this app, for apps that read pages, and as plain text. */
function copyBlocks(clipboard: DataTransfer, blocks: ReadonlyArray<NoteBlock>): void {
  const [only] = blocks;
  const isWords = blocks.length === 1 && only !== undefined && isTextLine(only);
  clipboard.setData("text/plain", isWords ? spansToText(only.spans) : blocksToText(blocks));
  clipboard.setData("text/html", toHtml(blocks.map(withoutItemLinks)));
  clipboard.setData(NOTE_TYPE, JSON.stringify(blocks));
}

const UPLOADABLE_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

/**
 * Reads picture files from the clipboard unless rich HTML + plain text accompany a spreadsheet
 * snapshot.
 */
export function readPastedFiles(clipboard: DataTransfer): Array<File> {
  if (clipboard.getData(NOTE_TYPE) !== "") return [];
  const plain = clipboard.getData("text/plain");
  const html = clipboard.getData("text/html");
  if (plain.trim() !== "" && html.trim() !== "") {
    const parsed = readPastedPage(html);
    if (parsed.some((block) => block.kind === "table") && blocksToText(parsed).trim() !== "") {
      return [];
    }
  }
  const files = [...clipboard.files];
  const images = files.filter((file) => UPLOADABLE_IMAGE_TYPES.has(file.type));
  if (images.length > 0) return images;
  return plain === "" ? files : [];
}

/** Copies what is selected. Returns false when nothing is. */
export function copySelected(event: ClipboardEvent, state: NoteState, noteId: string): boolean {
  const taken = takeSelected(state);
  if (taken.length === 0 || event.clipboardData === null) return false;
  event.preventDefault();
  copyBlocks(event.clipboardData, taken);
  lastCut = event.type === "cut" ? { noteId, payload: JSON.stringify(taken) } : undefined;
  return true;
}

function collectReminderIds(blocks: ReadonlyArray<NoteBlock>): Set<string> {
  const ids = new Set<string>();
  const addSpans = (spans: ReadonlyArray<NoteSpan>) => {
    for (const span of spans) {
      const id = readReminderSpanId(span);
      if (id !== undefined) ids.add(id);
    }
  };
  for (const block of blocks) {
    addSpans(block.spans);
    for (const row of block.rows ?? []) {
      for (const cell of row) addSpans(cell);
    }
  }
  return ids;
}

function stripReminderSpans(
  spans: ReadonlyArray<NoteSpan>,
  canKeepId: (id: string) => boolean,
): {
  readonly spans: Array<NoteSpan>;
  readonly stripped: boolean;
} {
  const next: Array<NoteSpan> = [];
  let stripped = false;
  for (const span of spans) {
    const place = readItemLink(span.href);
    if (place?.source === "reminders") {
      if (place.targetId !== undefined && canKeepId(place.targetId)) {
        next.push(span);
        continue;
      }
      stripped = true;
      const previous = next.at(-1);
      if (previous !== undefined && previous.href === undefined && previous.text.endsWith(" ")) {
        const trimmed = previous.text.slice(0, -1);
        if (trimmed === "") next.pop();
        else next[next.length - 1] = { ...previous, text: trimmed };
      }
      continue;
    }
    next.push(span);
  }
  return { spans: next, stripped };
}

function sanitizeBlock(
  block: NoteBlock,
  canKeepId: (id: string) => boolean,
): { readonly block: NoteBlock | undefined; readonly stripped: boolean } {
  const strippedSpans = stripReminderSpans(block.spans, canKeepId);
  if (block.rows === undefined) {
    if (strippedSpans.stripped && strippedSpans.spans.length === 0) {
      return { block: undefined, stripped: true };
    }
    return {
      block: { ...block, id: createNoteId(), spans: strippedSpans.spans },
      stripped: strippedSpans.stripped,
    };
  }
  let anyRowStripped = false;
  const rows = block.rows.map((row) =>
    row.map((cell) => {
      const result = stripReminderSpans(cell, canKeepId);
      if (result.stripped) anyRowStripped = true;
      return result.spans;
    }),
  );
  const stripped = strippedSpans.stripped || anyRowStripped;
  const allCellsEmpty = rows.every((row) => row.every((cell) => cell.length === 0));
  if (stripped && strippedSpans.spans.length === 0 && allCellsEmpty) {
    return { block: undefined, stripped: true };
  }
  return {
    block: { ...block, id: createNoteId(), spans: strippedSpans.spans, rows },
    stripped,
  };
}

function withNewIds(
  blocks: ReadonlyArray<NoteBlock>,
  canKeepId: (id: string) => boolean,
): { readonly blocks: Array<NoteBlock>; readonly stripped: boolean } {
  const kept: Array<NoteBlock> = [];
  let stripped = false;
  for (const block of blocks) {
    const result = sanitizeBlock(block, canKeepId);
    if (result.stripped) stripped = true;
    if (result.block !== undefined) kept.push(result.block);
  }
  return { blocks: kept, stripped };
}

function splitLines(text: string): ReadonlyArray<NoteBlock> {
  const lines = text.split("\n");
  const first = lines.findIndex((line) => line !== "");
  const trimmed =
    first === -1 ? [] : lines.slice(first, lines.findLastIndex((line) => line !== "") + 1);
  return trimmed.map((line) => createBlock("text", line === "" ? [] : [{ text: line }]));
}

/** Reads lines that Airdust copied, or nothing when another version of it wrote something else. */
function readOwnBlocks(
  state: NoteState,
  clipboard: DataTransfer,
  noteId: string,
  allowReminders: boolean,
): { readonly blocks: ReadonlyArray<NoteBlock>; readonly stripped: boolean } | undefined {
  const copied = clipboard.getData(NOTE_TYPE);
  const parsed = parseSaved<unknown>(copied, undefined);
  if (!isNoteBlocks(parsed)) return undefined;
  const isSameNoteCut =
    allowReminders &&
    lastCut !== undefined &&
    lastCut.noteId === noteId &&
    lastCut.payload === copied;
  const existingIds = isSameNoteCut ? collectReminderIds(deleteSelected(state).blocks) : undefined;
  const canKeepId = (id: string) =>
    existingIds !== undefined && !existingIds.has(id) && !deletedReminders.has(id);
  return withNewIds(parsed, canKeepId);
}

function pasteIntoPlainBlock(
  state: NoteState,
  text: string,
  own: { readonly blocks: ReadonlyArray<NoteBlock>; readonly stripped: boolean } | undefined,
): NoteState {
  if (own !== undefined) {
    if (own.blocks.length === 0) return state;
    if (!own.stripped && text !== "") return insertText(state, text);
    const [only] = own.blocks;
    const ownText =
      own.blocks.length === 1 && only !== undefined && isTextLine(only)
        ? spansToText(only.spans)
        : blocksToText(own.blocks);
    return ownText === "" ? state : insertText(state, ownText);
  }
  return text === "" ? state : insertText(state, text);
}

function isPlainCopiedUrl(blocks: ReadonlyArray<NoteBlock>, href: string): boolean {
  const [only] = blocks;
  if (blocks.length !== 1 || only === undefined || only.kind !== "text") return false;
  if (
    only.spans.some((span) => isItemSpan(span) || (span.href !== undefined && span.href !== href))
  ) {
    return false;
  }
  return spansToText(only.spans).trim() === href;
}

function pastePlainLink(
  state: NoteState,
  text: string,
  own: ReadonlyArray<NoteBlock> | undefined,
): NoteState | undefined {
  const href = text.trim();
  if (!LINK_PATTERN.test(href)) return undefined;
  const canLinkOver = own === undefined || isPlainCopiedUrl(own, href);
  if (canLinkOver && !isCollapsed(state.selection)) return linkSelected(state, href);
  if (own === undefined) return insertBlocks(state, [createBlock("text", [{ text: href, href }])]);
  return undefined;
}

/** Puts what is on the clipboard where the caret is. A link pasted on words is put on them. */
export function pasteInto(state: NoteState, clipboard: DataTransfer, noteId: string): NoteState {
  const text = clipboard.getData("text/plain").replaceAll("\r\n", "\n");
  const block = state.blocks.find((candidate) => candidate.id === state.selection.focus.blockId);
  const isPlainBlock = block?.kind === "code" || block?.kind === "table";
  const own = readOwnBlocks(state, clipboard, noteId, !isPlainBlock);
  if (isPlainBlock) return pasteIntoPlainBlock(state, text, own);
  const linked = pastePlainLink(state, text, own?.blocks);
  if (linked !== undefined) return linked;
  if (own !== undefined) return own.blocks.length === 0 ? state : insertBlocks(state, own.blocks);
  const blocks = readPastedPage(clipboard.getData("text/html"));
  return insertBlocks(state, blocks.length > 0 || text === "" ? blocks : splitLines(text));
}
