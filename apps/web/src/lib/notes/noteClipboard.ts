import { isNoteBlocks, type NoteBlock } from "@airdust/contracts";
import { blocksToText, spansToText } from "@airdust/shared/noteText";

import { parseSaved } from "../draftStorage.ts";
import { createBlockElement } from "./noteBlocks.ts";
import { isItemSpan, withoutItemLinks } from "./noteItemLinks.ts";
import { linkSelected } from "./noteLook.ts";
import { readPastedPage } from "./notePaste.ts";
import { insertBlocks, takeSelected } from "./notePieces.ts";
import { fillWithSpans } from "./noteSpans.ts";
import {
  createBlock,
  createNoteId,
  isCollapsed,
  isListKind,
  isTextLine,
  type NoteState,
} from "./noteState.ts";
import { insertText } from "./noteTyping.ts";

const NOTE_TYPE = "application/x-airdust-note";
const LINK_PATTERN = /^https?:\/\/\S+$/i;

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
export function copySelected(event: ClipboardEvent, state: NoteState): boolean {
  const taken = takeSelected(state);
  if (taken.length === 0 || event.clipboardData === null) return false;
  event.preventDefault();
  copyBlocks(event.clipboardData, taken);
  return true;
}

function withNewIds(blocks: ReadonlyArray<NoteBlock>): Array<NoteBlock> {
  return blocks.map((block) => ({ ...block, id: createNoteId() }));
}

function splitLines(text: string): ReadonlyArray<NoteBlock> {
  const lines = text.split("\n");
  const first = lines.findIndex((line) => line !== "");
  const trimmed =
    first === -1 ? [] : lines.slice(first, lines.findLastIndex((line) => line !== "") + 1);
  return trimmed.map((line) => createBlock("text", line === "" ? [] : [{ text: line }]));
}

/** Reads lines that Airdust copied, or nothing when another version of it wrote something else. */
function readOwnBlocks(copied: string): ReadonlyArray<NoteBlock> | undefined {
  const blocks = parseSaved<unknown>(copied, undefined);
  return isNoteBlocks(blocks) ? withNewIds(blocks) : undefined;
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
export function pasteInto(state: NoteState, clipboard: DataTransfer): NoteState {
  const text = clipboard.getData("text/plain").replaceAll("\r\n", "\n");
  const block = state.blocks.find((candidate) => candidate.id === state.selection.focus.blockId);
  if (block?.kind === "code" || block?.kind === "table") {
    return text === "" ? state : insertText(state, text);
  }
  const own = readOwnBlocks(clipboard.getData(NOTE_TYPE));
  const linked = pastePlainLink(state, text, own);
  if (linked !== undefined) return linked;
  const blocks = own ?? readPastedPage(clipboard.getData("text/html"));
  return insertBlocks(state, blocks.length > 0 || text === "" ? blocks : splitLines(text));
}
