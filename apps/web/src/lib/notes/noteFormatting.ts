import type { NoteBlock, NoteSpan } from "@airdust/contracts";

import {
  caretAt,
  type NotePoint,
  type NoteState,
  readRange,
  readSpansAt,
  writeSpansAt,
} from "./noteState.ts";
import { countCharacters, joinSpans, type SpanFormat, sliceSpans } from "./spanEdits.ts";

type SpanChange = (span: NoteSpan) => NoteSpan;

/** The words in a selection, for each line and cell it touches. */
function listSelectedParts(state: NoteState) {
  const range = readRange(state);
  if (range === undefined) return [];
  return state.blocks.slice(range.first, range.last + 1).flatMap((block, place) => {
    const isFirst = place === 0;
    const isLast = place === range.last - range.first;
    const cells =
      block.rows === undefined
        ? [undefined]
        : block.rows.flatMap((row, rowIndex) =>
            row.map((_cell, column) => ({ row: rowIndex, column })),
          );
    const indexOf = (cell: (typeof cells)[number]) =>
      cells.findIndex((other) => other?.row === cell?.row && other?.column === cell?.column);
    const firstCell = isFirst ? indexOf(range.from.cell) : 0;
    const lastCell = isLast ? indexOf(range.to.cell) : cells.length - 1;
    return cells.slice(firstCell, lastCell + 1).map((cell, cellPlace) => ({
      block,
      cell,
      from: isFirst && cellPlace === 0 ? range.from.offset : 0,
      to: isLast && firstCell + cellPlace === lastCell ? range.to.offset : Infinity,
    }));
  });
}

/** Changes how every selected word looks. */
export function changeSelectedSpans(state: NoteState, change: SpanChange): NoteState {
  const changed = new Map<string, NoteBlock>();
  for (const { block, cell, from, to } of listSelectedParts(state)) {
    const current = changed.get(block.id) ?? block;
    const spans = readSpansAt(current, { cell });
    const words = sliceSpans(spans, from, to).map(change);
    const next = joinSpans([...sliceSpans(spans, 0, from), ...words, ...sliceSpans(spans, to)]);
    changed.set(block.id, writeSpansAt(current, { cell }, next));
  }
  return { ...state, blocks: state.blocks.map((block) => changed.get(block.id) ?? block) };
}

/** Reads every selected word, of all lines and cells together. */
export function readSelectedWords(state: NoteState): Array<NoteSpan> {
  return listSelectedParts(state).flatMap(({ block, cell, from, to }) =>
    sliceSpans(readSpansAt(block, { cell }), from, to),
  );
}

/** Tells whether every selected word has a format. */
function isFormatted(state: NoteState, format: SpanFormat): boolean {
  const words = readSelectedWords(state);
  return countCharacters(words) > 0 && words.every((span) => span[format] === true);
}

/** Gives every selected word a format, or takes it away when all of them have it. */
export function toggleSelectedFormat(state: NoteState, format: SpanFormat): NoteState {
  const isOn = !isFormatted(state, format);
  return changeSelectedSpans(state, (span) => ({ ...span, [format]: isOn }));
}

/** Puts formats that were picked beforehand on the words typed since, and leaves the caret behind. */
export function formatTyped(
  state: NoteState,
  from: NotePoint,
  format: Partial<NoteSpan>,
): NoteState {
  const { focus } = state.selection;
  const typed = { ...state, selection: { anchor: from, focus } };
  const formatted = changeSelectedSpans(typed, (span) => ({ ...span, ...format }));
  return { ...formatted, selection: caretAt(focus) };
}

/** Tells whether a line belongs to the tick above it, which lines of an Apple note can. */
function isUnderTick(block: NoteBlock): boolean {
  return block.kind !== "check" && block.isDone !== undefined;
}

/** Ticks a line, or takes the tick away. */
export function toggleTick(state: NoteState, blockId: string): NoteState {
  const first = state.blocks.findIndex((block) => block.id === blockId);
  const isDone = state.blocks[first]?.isDone !== true;
  const next = state.blocks.findIndex((block, index) => index > first && !isUnderTick(block));
  const last = next === -1 ? state.blocks.length : next;
  const isTicked = (index: number) => index >= first && index < last;
  return {
    ...state,
    blocks: state.blocks.map((block, index) => (isTicked(index) ? { ...block, isDone } : block)),
  };
}

/** Moves the caret to the next cell of a table, or the one before, adding a row at the end. */
export function moveToCell(state: NoteState, step: 1 | -1): NoteState | undefined {
  const { focus } = state.selection;
  const table = state.blocks.find((block) => block.id === focus.blockId);
  const { cell } = focus;
  const width = table?.rows?.[0]?.length ?? 0;
  if (table?.rows === undefined || cell === undefined || width === 0) return undefined;
  const place = cell.row * width + cell.column + step;
  if (place < 0) return state;
  const row = Math.floor(place / width);
  const column = place % width;
  const isNewRow = row === table.rows.length;
  const rows = isNewRow ? [...table.rows, Array.from({ length: width }, () => [])] : table.rows;
  const offset = countCharacters(rows[row]?.[column] ?? []);
  return {
    blocks: isNewRow
      ? state.blocks.map((block) => (block.id === table.id ? { ...block, rows } : block))
      : state.blocks,
    selection: caretAt({ blockId: table.id, cell: { row, column }, offset }),
  };
}
