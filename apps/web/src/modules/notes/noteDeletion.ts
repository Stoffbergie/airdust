import { DEEPEST_NOTE_INDENT, type NoteBlock } from "@airdust/contracts";

import { countCharacters, joinSpans, replaceSpans, sliceSpans } from "./editor/spanEdits.ts";
import {
  caretAt,
  changeKind,
  createBlock,
  endOf,
  isListKind,
  isSamePoint,
  isTextLine,
  isWholeBlock,
  type NotePoint,
  type NoteRange,
  type NoteState,
  readRange,
  readSpansAt,
  replaceBlocks,
  startOf,
  writeSpansAt,
} from "./noteState.ts";

/** Empties the cells of a table between two places. An end that is missing is the end of the table. */
function clearCells(table: NoteBlock, from: NotePoint | undefined, to?: NotePoint): NoteBlock {
  const placeOf = (row: number, column: number) => row * 1000 + column;
  const start = from?.cell === undefined ? -1 : placeOf(from.cell.row, from.cell.column);
  const end = to?.cell === undefined ? Infinity : placeOf(to.cell.row, to.cell.column);
  const rows = (table.rows ?? []).map((row, rowIndex) =>
    row.map((cell, column) => {
      const place = placeOf(rowIndex, column);
      if (place < start || place > end) return cell;
      const head = place === start ? sliceSpans(cell, 0, from?.offset ?? 0) : [];
      const tail = place === end ? sliceSpans(cell, to?.offset ?? 0) : [];
      return joinSpans([...head, ...tail]);
    }),
  );
  return { ...table, rows };
}

/** What is left of a first line that is a table, picture or file. */
function keepStart(block: NoteBlock, from: NotePoint): ReadonlyArray<NoteBlock> {
  if (block.kind === "table") {
    if (isSamePoint(from, endOf(block))) return [block];
    return isSamePoint(from, startOf(block)) ? [] : [clearCells(block, from)];
  }
  return isWholeBlock(block) && from.offset > 0 ? [block] : [];
}

/** What is left of a last line that is a table, picture or file. */
function keepEnd(block: NoteBlock, to: NotePoint): ReadonlyArray<NoteBlock> {
  if (block.kind === "table") {
    if (isSamePoint(to, startOf(block))) return [block];
    return isSamePoint(to, endOf(block)) ? [] : [clearCells(block, undefined, to)];
  }
  return isWholeBlock(block) && to.offset === 0 ? [block] : [];
}

/**
 * Joins the words before a deleted range with the words after it. A line that is deleted from its
 * start leaves the line after it as it is.
 */
function joinRest(first: NoteBlock, last: NoteBlock, range: NoteRange): ReadonlyArray<NoteBlock> {
  const { from, to } = range;
  const head = isTextLine(first) ? sliceSpans(first.spans, 0, from.offset) : undefined;
  const tail = isTextLine(last) ? sliceSpans(last.spans, to.offset) : undefined;
  if (head === undefined && tail === undefined) return [];
  const spans = joinSpans([...(head ?? []), ...(tail ?? [])]);
  const isFirstGone = countCharacters(head ?? []) === 0;
  if (head === undefined || (isFirstGone && spans.length > 0)) return [{ ...last, spans }];
  return [{ ...(isFirstGone ? changeKind(first, "text") : first), spans }];
}

/** What is left of the first and last line of a deleted range. */
function keepEnds(blocks: ReadonlyArray<NoteBlock>, range: NoteRange): ReadonlyArray<NoteBlock> {
  const first = blocks[range.first]!;
  const last = blocks[range.last]!;
  const kept = [
    ...keepStart(first, range.from),
    ...joinRest(first, last, range),
    ...keepEnd(last, range.to),
  ];
  return kept.length === 0 ? [createBlock("text")] : kept;
}

/** Deletes what is selected and leaves the caret there. */
export function deleteSelected(state: NoteState): NoteState {
  const range = readRange(state);
  if (range === undefined) return state;
  const { from, to, first, last } = range;
  const block = state.blocks[first]!;
  if (first === last && !isWholeBlock(block)) {
    const isSameCell = from.cell?.row === to.cell?.row && from.cell?.column === to.cell?.column;
    const changed = isSameCell
      ? writeSpansAt(
          block,
          from,
          replaceSpans(readSpansAt(block, from), { from: from.offset, to: to.offset }, []),
        )
      : clearCells(block, from, to);
    return {
      blocks: replaceBlocks(state.blocks, { first, last }, [changed]),
      selection: caretAt(from),
    };
  }
  const kept = keepEnds(state.blocks, range);
  const start = kept.find((candidate) => candidate.id === from.blockId);
  const caret = start === undefined ? startOf(kept[0]!) : from;
  return {
    blocks: replaceBlocks(state.blocks, { first, last }, kept),
    selection: caretAt(start !== undefined && isWholeBlock(start) ? endOf(start) : caret),
  };
}

/** Selects a picture or file, which is how the next key deletes it. */
export function selectWhole(state: NoteState, block: NoteBlock): NoteState {
  return { ...state, selection: { anchor: startOf(block), focus: endOf(block) } };
}

/** Moves the text of a line behind the text of the line above it. */
function joinWithLineAbove({ blocks }: NoteState, index: number): NoteState {
  const above = blocks[index - 1]!;
  const joined = { ...above, spans: joinSpans([...above.spans, ...blocks[index]!.spans]) };
  return {
    blocks: replaceBlocks(blocks, { first: index - 1, last: index }, [joined]),
    selection: caretAt(endOf(above)),
  };
}

/** What Backspace does at the start of a line, or undefined when it does nothing there. */
export function deleteLineStart(state: NoteState, index: number): NoteState | undefined {
  const { blocks } = state;
  const block = blocks[index]!;
  const above = blocks[index - 1];
  if (isListKind(block.kind) && (block.indent ?? 0) > 0) return indentLines(state, -1);
  const hasWords = block.rows?.some((row) => row.some((cell) => cell.length > 0)) === true;
  if (hasWords) return undefined;
  if (block.kind !== "text") {
    const changed = replaceBlocks(blocks, { first: index, last: index }, [
      changeKind(block, "text"),
    ]);
    const start = { blockId: block.id, offset: 0 };
    return { blocks: changed, selection: caretAt(start) };
  }
  if (above === undefined) return undefined;
  if (!isWholeBlock(above) && above.kind !== "table") return joinWithLineAbove(state, index);
  const isEmpty = block.spans.length === 0 && index < blocks.length - 1;
  const left = isEmpty ? { ...state, blocks: blocks.toSpliced(index, 1) } : state;
  return isWholeBlock(above)
    ? selectWhole(left, above)
    : { ...left, selection: caretAt(endOf(above)) };
}

/** What Delete does at the end of a line, or undefined when it does nothing there. */
export function deleteLineEnd(state: NoteState, index: number): NoteState | undefined {
  const { blocks } = state;
  const block = blocks[index]!;
  const below = blocks[index + 1];
  if (below === undefined || block.kind === "table") return undefined;
  if (block.spans.length === 0 && !isWholeBlock(block)) {
    return { blocks: blocks.toSpliced(index, 1), selection: caretAt(startOf(below)) };
  }
  if (isWholeBlock(below)) return selectWhole(state, below);
  return below.kind === "table" || isWholeBlock(block)
    ? undefined
    : joinWithLineAbove(state, index + 1);
}

/** Moves the selected list lines a step to the right, or back. */
export function indentLines(state: NoteState, step: 1 | -1): NoteState {
  const range = readRange(state);
  if (range === undefined) return state;
  const blocks = [...state.blocks];
  let changed = false;
  for (let index = range.first; index <= range.last; index += 1) {
    const block = blocks[index]!;
    if (!isListKind(block.kind)) continue;
    const current = block.indent ?? 0;
    const above = blocks[index - 1];
    const deepest = above !== undefined && isListKind(above.kind) ? (above.indent ?? 0) + 1 : 0;
    const ceiling = step > 0 ? Math.max(current, deepest) : deepest;
    const indent = Math.max(0, Math.min(current + step, ceiling, DEEPEST_NOTE_INDENT));
    if (indent === current) continue;
    changed = true;
    const { indent: _old, ...line } = block;
    blocks[index] = indent === 0 ? line : { ...line, indent };
  }
  return changed ? { ...state, blocks } : state;
}
