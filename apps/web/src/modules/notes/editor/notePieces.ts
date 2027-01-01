import type { NoteBlock } from "@airdust/contracts";
import { blocksToText } from "@airdust/shared/notes/noteText";

import { deleteSelected } from "../noteDeletion.ts";
import {
  caretAt,
  createBlock,
  createNoteId,
  endOf,
  isCollapsed,
  isSamePoint,
  isTextLine,
  isWholeBlock,
  type NotePoint,
  type NoteState,
  readRange,
  readSpansAt,
  replaceBlocks,
} from "../noteState.ts";
import { insertSpans, insertText } from "./noteTyping.ts";
import { joinSpans, sliceSpans } from "./spanEdits.ts";

/** Takes the selected cells of a table. An end that is missing is the end of the table. */
function takeCells(table: NoteBlock, from: NotePoint | undefined, to?: NotePoint): NoteBlock {
  const { row: firstRow, column: firstColumn } = from?.cell ?? { row: 0, column: 0 };
  const { row: lastRow, column: lastColumn } = to?.cell ?? { row: Infinity, column: Infinity };
  const rows = (table.rows ?? []).slice(firstRow, lastRow + 1).map((row, index) => {
    const isFirstRow = index === 0;
    const isLastRow = firstRow + index === lastRow;
    const cells = row.map((cell, column) => {
      const isLeftOut = (isFirstRow && column < firstColumn) || (isLastRow && column > lastColumn);
      const start = isFirstRow && column === firstColumn ? from?.offset : 0;
      const end = isLastRow && column === lastColumn ? to?.offset : Infinity;
      return isLeftOut ? [] : sliceSpans(cell, start ?? 0, end);
    });
    return firstRow === lastRow ? cells.slice(firstColumn, lastColumn + 1) : cells;
  });
  return { ...table, rows };
}

function takeLineSlice(
  line: NoteBlock,
  slice: {
    readonly start: number;
    readonly end: number;
    readonly isFirst: boolean;
    readonly isEnd: boolean;
  },
): ReadonlyArray<NoteBlock> {
  const spans = sliceSpans(line.spans, slice.start, slice.end);
  const isTouched = (slice.isFirst && slice.start > 0) || (slice.isEnd && slice.end === 0);
  return spans.length === 0 && isTouched ? [] : [{ ...line, spans }];
}

/** Takes what is selected, as lines of its own. Part of a line is plain text. */
export function takeSelected(state: NoteState): Array<NoteBlock> {
  const range = readRange(state);
  if (range === undefined || isCollapsed(state.selection)) return [];
  const { from, to, first, last } = range;
  const block = state.blocks[first]!;
  if (first === last && !isWholeBlock(block)) {
    const isSameCell = from.cell?.row === to.cell?.row && from.cell?.column === to.cell?.column;
    if (!isSameCell) return [takeCells(block, from, to)];
    const isWholeLine = from.offset === 0 && isSamePoint(to, endOf(block));
    if (isTextLine(block) && isWholeLine) return [block];
    return [createBlock("text", sliceSpans(readSpansAt(block, from), from.offset, to.offset))];
  }
  return state.blocks.slice(first, last + 1).flatMap((line, index) => {
    const isFirst = index === 0;
    const isEnd = index === last - first;
    const start = isFirst ? from.offset : 0;
    const end = isEnd ? to.offset : Infinity;
    if (isWholeBlock(line)) return start === 1 || end === 0 ? [] : [line];
    if (isTextLine(line)) return takeLineSlice(line, { start, end, isFirst, isEnd });
    return [isFirst ? takeCells(line, from) : takeCells(line, undefined, isEnd ? to : undefined)];
  });
}

/** Cuts a line in two at a place. A side with nothing in it is left out. */
function splitLine(block: NoteBlock, offset: number) {
  if (isWholeBlock(block)) {
    return offset === 0 ? { before: [], after: [block] } : { before: [block], after: [] };
  }
  const head = sliceSpans(block.spans, 0, offset);
  const tail = sliceSpans(block.spans, offset);
  return {
    before: head.length === 0 ? [] : [{ ...block, spans: head }],
    after:
      tail.length === 0
        ? []
        : [{ ...block, id: head.length === 0 ? block.id : createNoteId(), spans: tail }],
  };
}

/** Puts lines below others. The two that meet become one line when `isJoined` says so. */
function putBelow(
  above: ReadonlyArray<NoteBlock>,
  below: ReadonlyArray<NoteBlock>,
  isJoined: (last: NoteBlock, first: NoteBlock) => boolean,
): ReadonlyArray<NoteBlock> {
  const last = above.at(-1);
  const [first] = below;
  if (last === undefined || first === undefined || !isJoined(last, first)) {
    return [...above, ...below];
  }
  const joined = { ...last, spans: joinSpans([...last.spans, ...first.spans]) };
  return [...above.slice(0, -1), joined, ...below.slice(1)];
}

/**
 * Tells whether a line goes in between other words. One that is put on an empty line stays as it
 * is.
 */
function isInline(added: NoteBlock, target: NoteBlock): boolean {
  if (added.kind === "text") return true;
  const isEmptyLine = target.kind === "text" && target.spans.length === 0;
  return isTextLine(added) && added.kind !== "code" && !isEmptyLine;
}

/** Puts lines where the caret is. The words around the caret stay before and after them. */
export function insertBlocks(selected: NoteState, added: ReadonlyArray<NoteBlock>): NoteState {
  const state = isCollapsed(selected.selection) ? selected : deleteSelected(selected);
  const range = readRange(state);
  const [only] = added;
  if (range === undefined || only === undefined) return selected;
  const index = range.first;
  const block = state.blocks[index]!;
  if (added.length === 1 && isInline(only, block)) return insertSpans(state, only.spans);
  if (block.kind === "table" || block.kind === "code") {
    if (added.some(isWholeBlock)) {
      const lines =
        block.kind === "code"
          ? (() => {
              const { before, after } = splitLine(block, range.from.offset);
              return [...before, ...added, ...after];
            })()
          : [block, ...added];
      return {
        blocks: replaceBlocks(state.blocks, { first: index, last: index }, lines),
        selection: caretAt(endOf(added.at(-1)!)),
      };
    }
    return insertText(state, blocksToText(added));
  }
  const { before, after } = splitLine(block, range.from.offset);
  const start = putBelow(before, added, (last, first) => isTextLine(last) && first.kind === "text");
  const lines = putBelow(
    start,
    after,
    (last, first) =>
      isTextLine(last) && isTextLine(first) && last.kind !== "code" && first.kind !== "code",
  );
  return {
    blocks: replaceBlocks(state.blocks, { first: index, last: index }, lines),
    selection: caretAt(endOf(start.at(-1)!)),
  };
}
