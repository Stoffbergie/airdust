import type { NoteBlock, NoteSpan } from "@airdust/contracts";
import { readItemLink, writeItemLink } from "@airdust/shared/links/itemLink";

import {
  caretAt,
  type NotePoint,
  type NoteState,
  readRange,
  readSpansAt,
  writeSpansAt,
} from "../noteState.ts";
import {
  countCharacters,
  joinSpans,
  readCharacters,
  type SpanFormat,
  sliceSpans,
} from "./spanEdits.ts";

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

/** Reads the selected text of each line and cell that has some, ignoring reminder badges. */
export function listSelectedTexts(state: NoteState) {
  return listSelectedParts(state).flatMap(({ block, cell, from, to }) => {
    const spans = sliceSpans(readSpansAt(block, { cell }), from, to).filter(
      (span) => readItemLink(span.href)?.source !== "reminders",
    );
    return readCharacters(spans)
      .split("\n")
      .flatMap((raw) => {
        const text = raw.replaceAll(/\s+/g, " ").trim();
        return text === "" ? [] : [{ blockId: block.id, cell, text }];
      });
  });
}

/** Reads the reminder id from a span if it is a reminder badge. */
export function readReminderSpanId(span: NoteSpan): string | undefined {
  const place = readItemLink(span.href);
  return place?.source === "reminders" ? place.targetId : undefined;
}

/** Finds the first selected line that already has a reminder badge. */
export function findSelectedReminderLine(
  state: NoteState,
): { readonly line: Pick<NotePoint, "blockId" | "cell">; readonly reminderId: string } | undefined {
  let fallback:
    | { readonly line: Pick<NotePoint, "blockId" | "cell">; readonly reminderId: string }
    | undefined;
  for (const { block, cell, from, to } of listSelectedParts(state)) {
    const lineSpans = readSpansAt(block, { cell });
    const selectedSpans = sliceSpans(lineSpans, from, to);
    if (countCharacters(selectedSpans) === 0) continue;
    const directId = selectedSpans.map(readReminderSpanId).find(Boolean);
    if (directId !== undefined) return { line: { blockId: block.id, cell }, reminderId: directId };
    if (fallback === undefined) {
      const lineId = lineSpans.map(readReminderSpanId).find(Boolean);
      if (lineId !== undefined)
        fallback = { line: { blockId: block.id, cell }, reminderId: lineId };
    }
  }
  return fallback;
}

/** Finds the line or table cell currently holding a specific reminder badge. */
export function findReminderLineById(
  blocks: ReadonlyArray<NoteBlock>,
  reminderId: string,
): Pick<NotePoint, "blockId" | "cell"> | undefined {
  for (const block of blocks) {
    if (block.spans.some((span) => readReminderSpanId(span) === reminderId)) {
      return { blockId: block.id };
    }
    for (const [rowIndex, row] of (block.rows ?? []).entries()) {
      for (const [column, cell] of row.entries()) {
        if (cell.some((span) => readReminderSpanId(span) === reminderId)) {
          return { blockId: block.id, cell: { row: rowIndex, column } };
        }
      }
    }
  }
  return undefined;
}

/** Whether a line or table cell already carries any reminder badge. */
export function hasReminderOnLine(
  blocks: ReadonlyArray<NoteBlock>,
  line: Pick<NotePoint, "blockId" | "cell">,
): boolean {
  const block = blocks.find((candidate) => candidate.id === line.blockId);
  if (block === undefined) return false;
  return readSpansAt(block, line).some((span) => readReminderSpanId(span) !== undefined);
}

function changeLineSpans(
  state: NoteState,
  line: Pick<NotePoint, "blockId" | "cell">,
  change: (spans: ReadonlyArray<NoteSpan>) => ReadonlyArray<NoteSpan>,
): NoteState {
  return {
    ...state,
    blocks: state.blocks.map((block) =>
      block.id === line.blockId
        ? writeSpansAt(block, line, joinSpans(change(readSpansAt(block, line))))
        : block,
    ),
  };
}

/** Appends a reminder badge to the end of a line or table cell. */
export function appendReminderBadge(
  state: NoteState,
  line: Pick<NotePoint, "blockId" | "cell">,
  text: string,
  reminderId: string,
): NoteState {
  const href = writeItemLink({ source: "reminders", targetId: reminderId });
  return changeLineSpans(state, line, (spans) => [...spans, { text: " " }, { text, href }]);
}

/** Removes a reminder badge wherever it currently lives in the note. */
export function dropReminderBadge(state: NoteState, reminderId: string): NoteState {
  const found = findReminderLineById(state.blocks, reminderId);
  if (found === undefined) return state;
  return changeLineSpans(state, found, (spans) => {
    const next: Array<NoteSpan> = [];
    for (const span of spans) {
      if (readReminderSpanId(span) === reminderId) {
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
    return next;
  });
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
