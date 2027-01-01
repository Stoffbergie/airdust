import type { NoteBlock, NoteBlockKind, NoteSpan } from "@airdust/contracts";

import { isItemSpan } from "../insert/noteItemLinks.ts";
import { deleteSelected, indentLines } from "../noteDeletion.ts";
import {
  caretAt,
  changeKind,
  createBlock,
  isCollapsed,
  isListKind,
  isWholeBlock,
  type NotePoint,
  type NoteState,
  readRange,
  readSpansAt,
  replaceBlocks,
  startOf,
  writeSpansAt,
} from "../noteState.ts";
import {
  countCharacters,
  type NoteSpans,
  readCharacters,
  readFormatAt,
  replaceSpans,
  sliceSpans,
} from "./spanEdits.ts";

/** What someone types at the start of a line to turn it into something else. */
const LINE_SHORTCUTS: ReadonlyMap<string, NoteBlockKind> = new Map([
  ["#", "heading"],
  ["##", "subheading"],
  ["-", "bullet"],
  ["*", "bullet"],
  ["[]", "check"],
  ["[ ]", "check"],
  ["1.", "number"],
  [">", "quote"],
  ["```", "code"],
]);

/** The line and place of the caret, once anything selected is deleted. */
function readCaret(selected: NoteState) {
  const state = isCollapsed(selected.selection) ? selected : deleteSelected(selected);
  const range = readRange(state);
  if (range === undefined) return undefined;
  return { state, index: range.first, point: range.from, block: state.blocks[range.first]! };
}

function putLineBeside(
  state: NoteState,
  index: number,
  { line, isBefore }: { readonly line: NoteBlock; readonly isBefore: boolean },
): NoteState {
  const blocks = state.blocks.toSpliced(isBefore ? index : index + 1, 0, line);
  return { blocks, selection: caretAt(startOf(line)) };
}

/** Puts words where the caret is, in the place of anything selected. */
export function insertSpans(selected: NoteState, spans: NoteSpans): NoteState {
  const caret = readCaret(selected);
  if (caret === undefined) return selected;
  const { state, index, point, block } = caret;
  if (isWholeBlock(block)) {
    const line = createBlock("text");
    const beside = putLineBeside(state, index, { line, isBefore: point.offset === 0 });
    return insertSpans(beside, spans);
  }
  const { offset } = point;
  const words = replaceSpans(readSpansAt(block, point), { from: offset, to: offset }, spans);
  return {
    blocks: replaceBlocks(state.blocks, { first: index, last: index }, [
      writeSpansAt(block, point, words),
    ]),
    selection: caretAt({ ...point, offset: offset + countCharacters(spans) }),
  };
}

/** Describes how text typed at a place looks when no other format is picked. */
export function readFormatBefore(
  blocks: ReadonlyArray<NoteBlock>,
  point: NotePoint,
): Partial<NoteSpan> {
  const block = blocks.find((candidate) => candidate.id === point.blockId);
  return block === undefined ? {} : readFormatAt(readSpansAt(block, point), point.offset);
}

/** Types text that looks like the text before it, apart from formats picked for it. */
export function insertText(
  selected: NoteState,
  text: string,
  format: Partial<NoteSpan> = {},
): NoteState {
  const caret = readCaret(selected);
  if (caret === undefined) return selected;
  const { state, point, block } = caret;
  const near = readFormatAt(readSpansAt(block, point), point.offset);
  return insertSpans(state, [{ ...near, ...format, text }]);
}

/** Starts a new line in code, or leaves the code after an empty line at its end. */
function breakCodeLine(state: NoteState, index: number, offset: number): NoteState {
  const block = state.blocks[index]!;
  const code = readCharacters(block.spans);
  if (offset < code.length || !code.endsWith("\n")) return insertText(state, "\n");
  const trimmed = { ...block, spans: sliceSpans(block.spans, 0, code.length - 1) };
  const blocks = replaceBlocks(state.blocks, { first: index, last: index }, [trimmed]);
  return putLineBeside({ ...state, blocks }, index, {
    line: createBlock("text"),
    isBefore: false,
  });
}

function nextLineLike(block: NoteBlock, spans: NoteSpans): NoteBlock {
  const line = createBlock(isListKind(block.kind) ? block.kind : "text", spans);
  if (!isListKind(block.kind)) return line;
  return {
    ...line,
    ...(block.kind === "check" ? { isDone: false } : {}),
    ...(block.indent === undefined ? {} : { indent: block.indent }),
  };
}

/** What Enter does: starts a new line, or ends a list when its last line is still empty. */
export function breakLine(selected: NoteState): NoteState {
  const caret = readCaret(selected);
  if (caret === undefined) return selected;
  const { state, index, point, block } = caret;
  if (block.kind === "table") return insertText(state, "\n");
  if (block.kind === "code") return breakCodeLine(state, index, point.offset);
  if (isWholeBlock(block)) {
    const isBefore = point.offset === 0;
    return putLineBeside(state, index, { line: createBlock("text"), isBefore });
  }
  const isEmpty = block.spans.length === 0;
  if (isEmpty && isListKind(block.kind)) {
    if ((block.indent ?? 0) > 0) return indentLines(state, -1);
    const line = changeKind(block, "text");
    return { ...state, blocks: replaceBlocks(state.blocks, { first: index, last: index }, [line]) };
  }
  if (point.offset === 0 && !isEmpty) {
    const blocks = state.blocks.toSpliced(index, 0, nextLineLike(block, []));
    return { ...state, blocks };
  }
  const above = { ...block, spans: sliceSpans(block.spans, 0, point.offset) };
  const below = nextLineLike(block, sliceSpans(block.spans, point.offset));
  return {
    blocks: replaceBlocks(state.blocks, { first: index, last: index }, [above, below]),
    selection: caretAt(startOf(below)),
  };
}

/**
 * Turns a line of text into a heading, list, quote or code when what stands before the caret asks
 * for it, or returns undefined.
 */
export function applyLineShortcut(state: NoteState): NoteState | undefined {
  const range = readRange(state);
  const block = range === undefined ? undefined : state.blocks[range.first];
  if (range === undefined || block?.kind !== "text") return undefined;
  const { offset } = range.from;
  const beforeSpans = sliceSpans(block.spans, 0, offset);
  if (beforeSpans.some(isItemSpan)) return undefined;
  const typed = readCharacters(beforeSpans).replaceAll("\u00a0", " ");
  const kind = LINE_SHORTCUTS.get(typed.trimEnd());
  if (kind === undefined) return undefined;
  const line = changeKind({ ...block, spans: sliceSpans(block.spans, offset) }, kind);
  return {
    blocks: replaceBlocks(state.blocks, { first: range.first, last: range.first }, [line]),
    selection: caretAt(startOf(line)),
  };
}
