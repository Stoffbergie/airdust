import type { NoteBlock } from "@airdust/contracts";

import {
  caretAt,
  endOf,
  isCollapsed,
  isListKind,
  isSamePoint,
  type NoteState,
  readRange,
  readSelectedLines,
  startOf,
} from "./noteState.ts";

/** Lines that move together, from the first up to and including the last. */
export interface MovingLines {
  readonly first: number;
  readonly last: number;
}

function isTrailingEmptyLine(blocks: ReadonlyArray<NoteBlock>, index: number): boolean {
  const block = blocks[index];
  return (
    index === blocks.length - 1 &&
    block?.kind === "text" &&
    block.spans.length === 0 &&
    (block.indent ?? 0) === 0
  );
}

/** Index past the last block that can be moved or dropped below (excludes the trailing typing line). */
function movableEnd(blocks: ReadonlyArray<NoteBlock>): number {
  return blocks.length > 0 && isTrailingEmptyLine(blocks, blocks.length - 1)
    ? blocks.length - 1
    : blocks.length;
}

/** Finds the last line that belongs to an item of a list: the ones further in below it. */
function findLastInside(blocks: ReadonlyArray<NoteBlock>, index: number): number {
  const limit = movableEnd(blocks);
  const item = blocks[index];
  if (item === undefined || index >= limit || !isListKind(item.kind)) {
    return Math.min(index, limit - 1);
  }
  const baseIndent = item.indent ?? 0;
  for (let place = index + 1; place < limit; place += 1) {
    if ((blocks[place]?.indent ?? 0) <= baseIndent) return place - 1;
  }
  return limit - 1;
}

/** Finds what moves with a line: everything that is selected when the line is part of that. */
export function findMovingLines(
  state: NoteState,
  blockId: string,
  useSelection = true,
): MovingLines | undefined {
  const { blocks } = state;
  const limit = movableEnd(blocks);
  const index = blocks.findIndex((block) => block.id === blockId);
  if (index === -1 || index >= limit) return undefined;
  const selected = useSelection ? readSelectedLines(state) : undefined;
  const isSelected = selected !== undefined && selected.first <= index && index <= selected.last;
  const first = isSelected ? selected.first : index;
  let last = Math.min(isSelected ? selected.last : index, limit - 1);
  if (first > last) return undefined;
  for (let place = first; place <= last; place += 1) {
    const insideLast = findLastInside(blocks, place);
    if (insideLast > last) last = insideLast;
    if (insideLast > place) place = insideLast;
  }
  return { first, last: Math.min(last, limit - 1) };
}

/** Resolves a raw drop boundary to a valid index, or undefined when the drop would do nothing. */
export function resolveDropBefore(
  blocks: ReadonlyArray<NoteBlock>,
  lines: MovingLines,
  rawBefore: number,
): number | undefined {
  const limit = movableEnd(blocks);
  let to = Math.max(0, Math.min(rawBefore, limit));
  const movingIndent = blocks[lines.first]?.indent ?? 0;
  if (to > 0) {
    while (to < limit && (blocks[to]?.indent ?? 0) > movingIndent) to += 1;
  }
  if (to >= lines.first && to <= lines.last + 1) return undefined;
  return to;
}

function isTrailingSentinel(
  range: NonNullable<ReturnType<typeof readRange>>,
  lines: MovingLines,
): boolean {
  return (
    range.first >= lines.first &&
    range.first <= lines.last &&
    range.last === lines.last + 1 &&
    range.to.offset === 0 &&
    range.to.cell === undefined
  );
}

function clampTrailingSentinel(
  selection: NoteState["selection"],
  rangeTo: NonNullable<ReturnType<typeof readRange>>["to"],
  movedEnd: NoteState["selection"]["focus"],
  following: NoteBlock | undefined,
): NoteState["selection"] {
  const clampedEnd =
    movedEnd.offset === 0 && following !== undefined && following.rows === undefined
      ? startOf(following)
      : movedEnd;
  return isSamePoint(selection.focus, rangeTo)
    ? { anchor: selection.anchor, focus: clampedEnd }
    : { anchor: clampedEnd, focus: selection.focus };
}

function clampBoundarySelection(
  state: NoteState,
  lines: MovingLines,
  nextBlocks: ReadonlyArray<NoteBlock>,
  placed: MovingLines,
): NoteState["selection"] {
  if (isCollapsed(state.selection)) return state.selection;
  const range = readRange(state);
  if (range === undefined) return state.selection;
  if (isTrailingSentinel(range, lines)) {
    return clampTrailingSentinel(
      state.selection,
      range.to,
      endOf(state.blocks[lines.last]!),
      nextBlocks[placed.last + 1],
    );
  }
  const startsInside = range.first >= lines.first && range.first <= lines.last;
  const endsInside = range.last >= lines.first && range.last <= lines.last;
  if (startsInside !== endsInside) return caretAt(startOf(nextBlocks[placed.first]!));
  if (startsInside) return state.selection;
  const nextFirst = nextBlocks.findIndex((block) => block.id === state.blocks[range.first]!.id);
  const nextLast = nextBlocks.findIndex((block) => block.id === state.blocks[range.last]!.id);
  return nextFirst < placed.first && placed.last < nextLast
    ? caretAt(startOf(nextBlocks[placed.first]!))
    : state.selection;
}

function maxIndentUnder(above: NoteBlock | undefined): number {
  if (above === undefined) return 0;
  const indent = above.indent ?? 0;
  return isListKind(above.kind) ? indent + 1 : indent;
}

function normalizeMovedIndent(
  moved: ReadonlyArray<NoteBlock>,
  previous: NoteBlock | undefined,
): Array<NoteBlock> {
  const result: Array<NoteBlock> = [];
  for (const block of moved) {
    const nextIndent = Math.min(block.indent ?? 0, maxIndentUnder(result.at(-1) ?? previous));
    if (nextIndent === (block.indent ?? 0)) {
      result.push(block);
    } else if (nextIndent === 0) {
      const { indent: _indent, ...rest } = block;
      result.push(rest);
    } else {
      result.push({ ...block, indent: nextIndent });
    }
  }
  return result;
}

/** Moves lines to stand in front of another one. The empty line to type in stays at the end. */
export function moveLines(state: NoteState, lines: MovingLines, before: number): NoteState {
  const { blocks } = state;
  const limit = movableEnd(blocks);
  const to = Math.min(before, limit);
  if (to >= lines.first && to <= lines.last + 1) return state;
  const isKept = (place: number) => place < lines.first || place > lines.last;
  const head = blocks.filter((_block, place) => place < to && isKept(place));
  const tail = blocks.filter((_block, place) => place >= to && isKept(place));
  const moved = normalizeMovedIndent(blocks.slice(lines.first, lines.last + 1), head.at(-1));
  const nextBlocks = [...head, ...moved, ...tail];
  const placed = { first: head.length, last: head.length + moved.length - 1 };
  return {
    blocks: nextBlocks,
    selection: clampBoundarySelection(state, lines, nextBlocks, placed),
  };
}

function findStepTarget(
  blocks: ReadonlyArray<NoteBlock>,
  lines: MovingLines,
  step: 1 | -1,
): number | undefined {
  const indent = blocks[lines.first]?.indent ?? 0;
  if (step === 1) {
    const next = blocks[lines.last + 1];
    if (next === undefined || (indent > 0 && (next.indent ?? 0) < indent)) return undefined;
    return findLastInside(blocks, lines.last + 1) + 1;
  }
  if (lines.first === 0) return undefined;
  const above = blocks
    .slice(0, lines.first)
    .findLastIndex((block) => (block.indent ?? 0) <= indent);
  if (above === -1) return undefined;
  return indent > 0 && (blocks[above]?.indent ?? 0) < indent ? undefined : above;
}

/** Moves the selected lines one line up or down, past everything inside the item they pass. */
export function stepLines(state: NoteState, step: 1 | -1): NoteState {
  const selected = readSelectedLines(state);
  const blockId = selected?.blocks[0]?.id ?? state.selection.focus.blockId;
  const lines = findMovingLines(state, blockId);
  if (lines === undefined) return state;
  const target = findStepTarget(state.blocks, lines, step);
  return target === undefined ? state : moveLines(state, lines, target);
}
