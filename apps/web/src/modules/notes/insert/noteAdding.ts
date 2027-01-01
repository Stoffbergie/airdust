import type { NoteBlock, NoteBlockKind, NoteFile } from "@airdust/contracts";

import { insertBlocks } from "../editor/notePieces.ts";
import { readCharacters, sliceSpans } from "../editor/spanEdits.ts";
import { deleteSelected } from "../noteDeletion.ts";
import {
  caretAt,
  createBlock,
  endOf,
  isCollapsed,
  isSamePoint,
  isTextLine,
  keepSelection,
  type NotePoint,
  type NoteSelection,
  type NoteState,
  readRange,
  startOf,
} from "../noteState.ts";
import { isItemSpan } from "./noteItemLinks.ts";
import { turnInto } from "./noteKinds.ts";

const TABLE_SIZE = 3;
const REQUEST_PATTERN = /(?:^|\s)\/((?:[\p{L}\p{N}][\p{L}\p{N} .,&'@_-]{0,40})?)$/u;

/** A slash with the words typed after it, which asks to add something. */
export interface AddRequest {
  readonly words: string;
  readonly selection: NoteSelection;
}

/** Reads the slash and words in front of the caret, when they ask to add something. */
export function readAddRequest({ blocks, selection }: NoteState): AddRequest | undefined {
  const { focus } = selection;
  const block = blocks.find((candidate) => candidate.id === focus.blockId);
  if (block === undefined || !isCollapsed(selection)) return undefined;
  if (!isTextLine(block) || block.kind === "code") return undefined;
  const before = readCharacters(sliceSpans(block.spans, 0, focus.offset)).replaceAll("\u00a0", " ");
  const words = REQUEST_PATTERN.exec(before)?.[1];
  if (words === undefined) return undefined;
  const offset = focus.offset - words.length - 1;
  if (sliceSpans(block.spans, offset, focus.offset).some(isItemSpan)) return undefined;
  return { words, selection: { anchor: { ...focus, offset }, focus } };
}

/** Takes away the slash and the words after it. */
export function dropRequest(state: NoteState): NoteState {
  const request = readAddRequest(state);
  return request === undefined ? state : deleteSelected({ ...state, selection: request.selection });
}

function createTable(): NoteBlock {
  const rows = Array.from({ length: TABLE_SIZE }, () =>
    Array.from({ length: TABLE_SIZE }, () => []),
  );
  return { ...createBlock("table"), rows };
}

/** Puts a table where the slash was, with the caret in its first cell. */
export function addTable(state: NoteState): NoteState {
  const table = createTable();
  const { blocks } = insertBlocks(dropRequest(state), [table]);
  return { blocks, selection: caretAt(startOf(table)) };
}

/** Turns the line of the slash into another kind. */
export function addKind(state: NoteState, kind: NoteBlockKind): NoteState {
  return turnInto(dropRequest(state), kind);
}

/** Where pictures should be put once they finish uploading. */
export interface PictureTarget {
  readonly selection: NoteSelection;
  readonly slash?: {
    readonly selection: NoteSelection;
    readonly words: string;
    readonly blockLength: number;
  };
  readonly prefix?: string;
  readonly selectedText?: string;
  readonly blockLength?: number;
  readonly wasAtEnd?: boolean;
}

function captureBlockRange(state: NoteState, block: NoteBlock) {
  const { anchor, focus } = state.selection;
  const isSameBlock = !isCollapsed(state.selection) && anchor.blockId === focus.blockId;
  const range = isSameBlock ? readRange(state) : undefined;
  const prefixEnd = range?.from.offset ?? focus.offset;
  return {
    prefix: prefixEnd > 0 ? readCharacters(sliceSpans(block.spans, 0, prefixEnd)) : undefined,
    selectedText:
      range === undefined
        ? undefined
        : readCharacters(sliceSpans(block.spans, range.from.offset, range.to.offset)),
  };
}

/** Captures where a picture upload should land, including its slash command or text prefix. */
export function capturePictureTarget(state: NoteState, removeSlash: boolean): PictureTarget {
  const block = state.blocks.find((candidate) => candidate.id === state.selection.focus.blockId);
  if (block === undefined || !isTextLine(block)) return { selection: state.selection };
  const blockLength = readCharacters(block.spans).length;
  const request = removeSlash ? readAddRequest(state) : undefined;
  const { prefix, selectedText } = captureBlockRange(state, block);
  const wasAtEnd = block === state.blocks.at(-1) && block.kind === "text" && blockLength === 0;
  return {
    selection: state.selection,
    ...(request === undefined ? {} : { slash: { ...request, blockLength } }),
    ...(prefix === undefined ? {} : { prefix }),
    ...(selectedText === undefined ? {} : { selectedText }),
    blockLength,
    ...(wasAtEnd ? { wasAtEnd: true } : {}),
  };
}

function isSameSelection(a: NoteSelection, b: NoteSelection): boolean {
  return isSamePoint(a.anchor, b.anchor) && isSamePoint(a.focus, b.focus);
}

function findMatchingSlash(
  state: NoteState,
  slash: NonNullable<PictureTarget["slash"]>,
): NoteSelection | undefined {
  const block = state.blocks.find((candidate) => candidate.id === slash.selection.anchor.blockId);
  if (block === undefined || !isTextLine(block)) return undefined;
  const text = readCharacters(block.spans);
  if (slash.selection.focus.offset <= text.length) {
    const atSaved = readAddRequest({ ...state, selection: caretAt(slash.selection.focus) });
    if (
      atSaved !== undefined &&
      atSaved.words === slash.words &&
      isSamePoint(atSaved.selection.anchor, slash.selection.anchor)
    ) {
      return atSaved.selection;
    }
  }
  const needle = `/${slash.words}`;
  const expected = slash.selection.anchor.offset + (text.length - slash.blockLength);
  if (expected < 0 || !text.startsWith(needle, expected)) return undefined;
  const shifted = readAddRequest({
    ...state,
    selection: caretAt({ blockId: block.id, offset: expected + needle.length }),
  });
  return shifted?.words === slash.words ? shifted.selection : undefined;
}

function matchBlockRangeAt(
  text: string,
  from: number,
  selectedText: string,
  prefix: string | undefined,
): boolean {
  if (from < 0 || from + selectedText.length > text.length) return false;
  if (text.slice(from, from + selectedText.length) !== selectedText) return false;
  return prefix === undefined || text.slice(0, from).endsWith(prefix);
}

function findSameBlockRange(block: NoteBlock, target: PictureTarget): NoteSelection | undefined {
  if (!isTextLine(block) || target.selectedText === undefined || target.blockLength === undefined) {
    return undefined;
  }
  const text = readCharacters(block.spans);
  const { anchor, focus } = target.selection;
  const from = Math.min(anchor.offset, focus.offset);
  const delta = text.length - target.blockLength;
  const shiftedFrom = from + delta;
  let resolvedFrom: number | undefined;
  if (matchBlockRangeAt(text, shiftedFrom, target.selectedText, target.prefix)) {
    resolvedFrom = shiftedFrom;
  } else if (matchBlockRangeAt(text, from, target.selectedText, target.prefix)) {
    resolvedFrom = from;
  }
  if (resolvedFrom === undefined) return undefined;
  const resolvedTo = resolvedFrom + target.selectedText.length;
  const isReversed = anchor.offset > focus.offset;
  return {
    anchor: { ...anchor, offset: isReversed ? resolvedTo : resolvedFrom },
    focus: { ...focus, offset: isReversed ? resolvedFrom : resolvedTo },
  };
}

function findSavedRange(
  blocks: ReadonlyArray<NoteBlock>,
  target: PictureTarget,
): NoteSelection | undefined {
  const { selection } = target;
  if (isCollapsed(selection)) return undefined;
  if (selection.anchor.blockId === selection.focus.blockId && target.selectedText !== undefined) {
    const block = blocks.find((candidate) => candidate.id === selection.focus.blockId);
    return block === undefined ? undefined : findSameBlockRange(block, target);
  }
  const ids = new Set(blocks.map((candidate) => candidate.id));
  if (!ids.has(selection.anchor.blockId) || !ids.has(selection.focus.blockId)) return undefined;
  return keepSelection(blocks, selection, new Map());
}

function resolveInsertSelection(
  working: NoteState,
  target: PictureTarget,
  wasHere: boolean,
): NoteSelection {
  if (wasHere) return working.selection;
  const savedRange = findSavedRange(working.blocks, target);
  if (savedRange !== undefined) return savedRange;
  const focus = target.selection.focus;
  const block = working.blocks.find((candidate) => candidate.id === focus.blockId);
  if (block === undefined) {
    const last = working.blocks.at(-1);
    return target.wasAtEnd === true && last !== undefined
      ? caretAt(endOf(last))
      : keepSelection(working.blocks, caretAt(focus), new Map());
  }
  if (target.prefix !== undefined && target.blockLength !== undefined && isTextLine(block)) {
    const text = readCharacters(block.spans);
    const expected = focus.offset + (text.length - target.blockLength);
    if (expected >= target.prefix.length && text.slice(0, expected).endsWith(target.prefix)) {
      return caretAt({ ...focus, offset: expected });
    }
  }
  return keepSelection(working.blocks, caretAt(focus), new Map());
}

function shiftAfterDeletion(point: NotePoint, deleted: NoteSelection): NotePoint {
  if (
    point.blockId !== deleted.anchor.blockId ||
    point.cell !== undefined ||
    point.offset <= deleted.anchor.offset
  ) {
    return point;
  }
  const removed = deleted.focus.offset - deleted.anchor.offset;
  return { ...point, offset: Math.max(deleted.anchor.offset, point.offset - removed) };
}

function remapSplitPoint(
  point: NotePoint,
  split: {
    readonly blockId: string;
    readonly offset: number;
    readonly afterId: string;
    readonly keepAtBoundary: boolean;
  },
): NotePoint {
  if (point.blockId !== split.blockId || point.cell !== undefined) return point;
  const staysBefore = split.keepAtBoundary
    ? point.offset <= split.offset
    : point.offset < split.offset;
  if (staysBefore) return point;
  return { ...point, blockId: split.afterId, offset: point.offset - split.offset };
}

function remapAfterSplit(
  blocks: ReadonlyArray<NoteBlock>,
  selection: NoteSelection,
  split: { readonly blockId: string; readonly offset: number; readonly afterId: string },
): NoteSelection {
  const range = isCollapsed(selection) ? undefined : readRange({ blocks, selection });
  const anchorAtEnd = range !== undefined && isSamePoint(range.to, selection.anchor);
  const focusAtEnd = range !== undefined && isSamePoint(range.to, selection.focus);
  return {
    anchor: remapSplitPoint(selection.anchor, { ...split, keepAtBoundary: anchorAtEnd }),
    focus: remapSplitPoint(selection.focus, { ...split, keepAtBoundary: focusAtEnd }),
  };
}

/** Puts pictures at a saved target, keeping any unrelated selection the user made while waiting. */
export function addPicturesAt(
  state: NoteState,
  files: ReadonlyArray<NoteFile>,
  target: PictureTarget,
): NoteState {
  if (files.length === 0) return state;
  const added = files.map((file) => ({ ...createBlock("picture"), file }));
  const wasHere = isSameSelection(state.selection, target.selection);
  let working = state;
  let insertSelection: NoteSelection | undefined;
  let preservedSelection = state.selection;
  if (target.slash !== undefined) {
    const matched = findMatchingSlash(working, target.slash);
    if (matched !== undefined) {
      working = deleteSelected({ ...working, selection: matched });
      insertSelection = working.selection;
      preservedSelection = {
        anchor: shiftAfterDeletion(preservedSelection.anchor, matched),
        focus: shiftAfterDeletion(preservedSelection.focus, matched),
      };
    }
  }
  const resolved = insertSelection ?? resolveInsertSelection(working, target, wasHere);
  const existingIds = new Set(working.blocks.map((block) => block.id));
  const inserted = insertBlocks({ ...working, selection: resolved }, added);
  if (wasHere) return inserted;
  const lastAddedIndex = inserted.blocks.findIndex((block) => block.id === added.at(-1)!.id);
  const afterBlock = lastAddedIndex === -1 ? undefined : inserted.blocks[lastAddedIndex + 1];
  const resolvedRange = readRange({ blocks: working.blocks, selection: resolved });
  const splitEnd = resolvedRange?.to ?? resolved.focus;
  const wasSplit =
    afterBlock !== undefined && !existingIds.has(afterBlock.id) && splitEnd.cell === undefined;
  const remapped = wasSplit
    ? remapAfterSplit(working.blocks, preservedSelection, {
        blockId: splitEnd.blockId,
        offset: splitEnd.offset,
        afterId: afterBlock.id,
      })
    : preservedSelection;
  return {
    blocks: inserted.blocks,
    selection: keepSelection(inserted.blocks, remapped, new Map()),
  };
}
