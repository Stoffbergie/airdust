import * as NodeZlib from "node:zlib";

import type { NoteBlock, NoteBlockKind, NoteSpan } from "@airdust/contracts";
import {
  blocksToText,
  boundIndent,
  spansToText,
  summarizeBlocks,
} from "@airdust/shared/notes/noteText";

import { readNestedMessage } from "../../formats/protobufReader.ts";
import {
  joinSpans,
  type NoteAttachmentRef,
  type NoteLine,
  type NoteParagraphStyle,
  readStyledLines,
} from "./noteRuns.ts";

const LINE_KINDS: ReadonlyMap<number, NoteBlockKind> = new Map([
  [0, "heading"],
  [1, "heading"],
  [2, "subheading"],
  [4, "code"],
  [100, "bullet"],
  [101, "bullet"],
  [102, "number"],
]);

const LIST_KINDS: ReadonlySet<NoteBlockKind> = new Set(["check", "bullet", "number"]);

type NewBlock = Omit<NoteBlock, "id">;

/** What stands in a note's text for an attachment: words between the others, or a line of its own. */
export type NoteAttachmentContent = { readonly text: string } | { readonly block: NewBlock };

/** Lines of one note, with their plain text and checklist progress. */
export interface DecodedNoteContent {
  readonly blocks: ReadonlyArray<NoteBlock>;
  readonly text: string;
  readonly snippet: string;
  readonly checklistDone: number;
  readonly checklistTotal: number;
}

/** Unpacks the compressed blobs Apple Notes stores. */
export function gunzipIfNeeded(data: Uint8Array): Uint8Array {
  return data[0] === 0x1f && data[1] === 0x8b ? NodeZlib.gunzipSync(data) : data;
}

function describeStyle(style: NoteParagraphStyle): Omit<NewBlock, "spans"> {
  const depth = boundIndent(style.indent);
  const indent = depth > 0 ? { indent: depth } : {};
  if (style.checklistItem !== undefined) {
    return { kind: "check", isDone: style.checklistItem.isDone, ...indent };
  }
  const kind = LINE_KINDS.get(style.name) ?? "text";
  if (kind === "bullet" || kind === "number") return { kind, ...indent };
  return { kind: kind === "text" && style.isQuote ? "quote" : kind };
}

/**
 * Gives a list item one marker, in front of the first thing in it, also when that is a picture.
 * What else is in the item is indented below it, so that the numbers of the list go on.
 */
function keepOneMarker(
  item: Omit<NewBlock, "spans">,
  blocks: ReadonlyArray<NewBlock>,
): Array<NewBlock> {
  const [first] = blocks;
  const hasMarker = first?.kind === item.kind;
  const { isDone } = item;
  const below = {
    indent: boundIndent((item.indent ?? 0) + 1),
    ...(isDone === undefined ? {} : { isDone }),
  };
  const rest = blocks
    .slice(hasMarker ? 1 : 0)
    .map((block): NewBlock =>
      block.kind === item.kind
        ? { kind: "text", spans: block.spans, ...below }
        : { ...block, ...below },
    );
  return [hasMarker ? first : { ...item, spans: [] }, ...rest];
}

function toBlocks(
  line: NoteLine,
  readAttachment: (ref: NoteAttachmentRef) => NoteAttachmentContent,
): Array<NewBlock> {
  const style = describeStyle(line.style);
  const blocks: Array<NewBlock> = [];
  let spans: Array<NoteSpan> = [];
  for (const piece of line.pieces) {
    if ("span" in piece) {
      spans.push(piece.span);
      continue;
    }
    const content = readAttachment(piece.attachment);
    if ("text" in content) {
      spans.push({ text: content.text });
      continue;
    }
    if (spansToText(spans).trim() !== "") blocks.push({ ...style, spans: joinSpans(spans) });
    blocks.push(content.block);
    spans = [];
  }
  if (blocks.length === 0 || spansToText(spans).trim() !== "") {
    blocks.push({ ...style, spans: joinSpans(spans) });
  }
  return LIST_KINDS.has(style.kind) ? keepOneMarker(style, blocks) : blocks;
}

/** Puts lines of code, and lines of a quote, that follow each other into one block. */
function joinLines(blocks: ReadonlyArray<NewBlock>): Array<NewBlock> {
  const joined: Array<NewBlock> = [];
  for (const block of blocks) {
    const last = joined.at(-1);
    if (last?.kind === block.kind && (block.kind === "code" || block.kind === "quote")) {
      const spans = joinSpans([...last.spans, { text: "\n" }, ...block.spans]);
      joined[joined.length - 1] = { ...last, spans };
    } else {
      joined.push(block);
    }
  }
  return joined;
}

function isBlank(block: NewBlock | undefined): boolean {
  return block?.kind === "text" && spansToText(block.spans).trim() === "";
}

/**
 * Leaves out the title, which is the first line of the text, and empty lines around the rest. A
 * title that is a list item stays, as it can be a task or have a number. So does a picture or table
 * at the start of a note without a title.
 */
function removeTitle(blocks: ReadonlyArray<NewBlock>, title: string): ReadonlyArray<NewBlock> {
  const [first] = blocks;
  const isTitle =
    first !== undefined &&
    title.trim() !== "" &&
    !LIST_KINDS.has(first.kind) &&
    spansToText(first.spans).trim() === title.trim();
  const rest = isTitle ? blocks.slice(1) : blocks;
  const start = rest.findIndex((block) => !isBlank(block));
  return start === -1 ? [] : rest.slice(start, rest.findLastIndex((block) => !isBlank(block)) + 1);
}

/**
 * Decodes a note body, putting tables, tags and files where they appear. Throws when the data holds
 * no text at all, which even an empty note has.
 */
export function decodeNoteContent(
  data: Uint8Array,
  title = "",
  readAttachment: (ref: NoteAttachmentRef) => NoteAttachmentContent = () => ({
    text: "[attachment]",
  }),
): DecodedNoteContent {
  const lines = readStyledLines(readNestedMessage(gunzipIfNeeded(data), 2, 3));
  if (lines === undefined) throw new Error("The note data holds no text.");
  const found = lines.flatMap((line) => toBlocks(line, readAttachment));
  const blocks = joinLines(removeTitle(found, title)).map((block, index) => ({
    id: String(index),
    ...block,
  }));
  return { blocks, text: blocksToText(blocks), ...summarizeBlocks(blocks) };
}
