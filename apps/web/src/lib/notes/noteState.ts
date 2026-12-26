// @effect-diagnostics cryptoRandomUUID:off
import type { NoteBlock, NoteBlockKind } from "@airdust/contracts";

import { countCharacters, type NoteSpans } from "./spanEdits.ts";

interface CellPlace {
  readonly row: number;
  readonly column: number;
}

/** A place between two characters of a line, or of a cell when the line is a table. */
export interface NotePoint {
  readonly blockId: string;
  readonly offset: number;
  readonly cell?: CellPlace | undefined;
}

export interface NoteSelection {
  readonly anchor: NotePoint;
  readonly focus: NotePoint;
}

/** The lines of a note that is being edited, and what is selected in them. */
export interface NoteState {
  readonly blocks: ReadonlyArray<NoteBlock>;
  readonly selection: NoteSelection;
}

/** A selection in the order of the text, with the lines it starts and ends in. */
export interface NoteRange {
  readonly from: NotePoint;
  readonly to: NotePoint;
  readonly first: number;
  readonly last: number;
}

const LIST_KINDS: ReadonlySet<NoteBlockKind> = new Set(["check", "bullet", "number"]);

export function isListKind(kind: NoteBlockKind): boolean {
  return LIST_KINDS.has(kind);
}

/** Tells whether a line is a picture or file, which is selected and deleted as a whole. */
export function isWholeBlock(block: NoteBlock): boolean {
  return block.kind === "picture" || block.kind === "file";
}

/** Tells whether a line has words of its own, which can be joined with those of another line. */
export function isTextLine(block: NoteBlock): boolean {
  return !isWholeBlock(block) && block.kind !== "table";
}

export function createNoteId(): string {
  return crypto.randomUUID();
}

export function createBlock(kind: NoteBlockKind, spans: NoteSpans = []): NoteBlock {
  return { id: createNoteId(), kind, spans };
}

/** Changes what a line is and keeps its words. */
export function changeKind(block: NoteBlock, kind: NoteBlockKind): NoteBlock {
  const { id, spans, indent, isDone } = block;
  if (!isListKind(kind)) return { id, kind, spans };
  return {
    id,
    kind,
    spans,
    ...(kind === "check" ? { isDone: isDone === true } : {}),
    ...(indent === undefined ? {} : { indent }),
  };
}

/** Reads the words at a place: of the line, or of the cell. */
export function readSpansAt(block: NoteBlock, { cell }: Pick<NotePoint, "cell">): NoteSpans {
  return cell === undefined ? block.spans : (block.rows?.[cell.row]?.[cell.column] ?? []);
}

/** Changes the words at a place: of the line, or of the cell. */
export function writeSpansAt(
  block: NoteBlock,
  { cell }: Pick<NotePoint, "cell">,
  spans: NoteSpans,
): NoteBlock {
  if (cell === undefined) return { ...block, spans };
  const rows = (block.rows ?? []).map((row, rowIndex) =>
    rowIndex === cell.row
      ? row.map((old, columnIndex) => (columnIndex === cell.column ? spans : old))
      : row,
  );
  return { ...block, rows };
}

export function caretAt(point: NotePoint): NoteSelection {
  return { anchor: point, focus: point };
}

/** Finds the place before the first character of a line. */
export function startOf(block: NoteBlock): NotePoint {
  const cell = block.kind === "table" ? { cell: { row: 0, column: 0 } } : {};
  return { blockId: block.id, offset: 0, ...cell };
}

/** Finds the place after the last character of a line. */
export function endOf(block: NoteBlock): NotePoint {
  if (isWholeBlock(block)) return { blockId: block.id, offset: 1 };
  if (block.kind !== "table") {
    return { blockId: block.id, offset: countCharacters(block.spans) };
  }
  const row = Math.max(0, (block.rows?.length ?? 0) - 1);
  const column = Math.max(0, (block.rows?.[row]?.length ?? 0) - 1);
  const cell = { row, column };
  return { blockId: block.id, offset: countCharacters(readSpansAt(block, { cell })), cell };
}

function comparePoints(a: NotePoint, b: NotePoint): number {
  return (
    (a.cell?.row ?? 0) - (b.cell?.row ?? 0) ||
    (a.cell?.column ?? 0) - (b.cell?.column ?? 0) ||
    a.offset - b.offset
  );
}

export function isSamePoint(a: NotePoint, b: NotePoint): boolean {
  return a.blockId === b.blockId && comparePoints(a, b) === 0;
}

/** Puts a selection in the order of the text, or returns undefined when its lines are gone. */
export function readRange({ blocks, selection }: NoteState): NoteRange | undefined {
  const { anchor, focus } = selection;
  const anchorIndex = blocks.findIndex((block) => block.id === anchor.blockId);
  const focusIndex = blocks.findIndex((block) => block.id === focus.blockId);
  if (anchorIndex === -1 || focusIndex === -1) return undefined;
  const isForward = (anchorIndex - focusIndex || comparePoints(anchor, focus)) <= 0;
  return isForward
    ? { from: anchor, to: focus, first: anchorIndex, last: focusIndex }
    : { from: focus, to: anchor, first: focusIndex, last: anchorIndex };
}

/** Finds the lines that something is selected of. A last line that is only touched is left out. */
export function readSelectedLines(state: NoteState) {
  const range = readRange(state);
  if (range === undefined) return undefined;
  const isTouched = range.last > range.first && range.to.offset === 0 && !range.to.cell;
  const lines = { first: range.first, last: isTouched ? range.last - 1 : range.last };
  return { ...lines, blocks: state.blocks.slice(lines.first, lines.last + 1) };
}

export function isCollapsed({ anchor, focus }: NoteSelection): boolean {
  return isSamePoint(anchor, focus);
}

/** Replaces lines by other lines. */
export function replaceBlocks(
  blocks: ReadonlyArray<NoteBlock>,
  range: { readonly first: number; readonly last: number },
  added: ReadonlyArray<NoteBlock>,
): Array<NoteBlock> {
  return [...blocks.slice(0, range.first), ...added, ...blocks.slice(range.last + 1)];
}

/** Makes sure a note ends with a line of text, so there is always a place to go on typing. */
export function withLastLine(blocks: ReadonlyArray<NoteBlock>): ReadonlyArray<NoteBlock> {
  return blocks.at(-1)?.kind === "text" ? blocks : [...blocks, createBlock("text")];
}

/**
 * Makes sure the lines that take the place of others end with a line of text. The empty line
 * someone is about to type in stays, although it is not part of what is saved.
 */
export function withTypedLine(
  { blocks: shown, selection }: NoteState,
  blocks: ReadonlyArray<NoteBlock>,
): ReadonlyArray<NoteBlock> {
  const last = shown.at(-1);
  const isThere = blocks.some((block) => block.id === last?.id);
  const isUsed = last?.id === selection.focus.blockId || last?.id === selection.anchor.blockId;
  if (!isUsed || last === undefined || last.spans.length > 0 || isThere) {
    return withLastLine(blocks);
  }
  return [...blocks, last];
}

/** Leaves out the empty lines at the end, which are only there to type in. */
export function withoutLastLines(blocks: ReadonlyArray<NoteBlock>): ReadonlyArray<NoteBlock> {
  const last = blocks.findLastIndex((block) => block.kind !== "text" || block.spans.length > 0);
  return blocks.slice(0, last + 1);
}

/** Names the line or cell someone types in, so that typing on there is undone at once. */
export function describePlace({ blockId, cell }: NotePoint): string {
  return cell === undefined ? blockId : `${blockId}:${String(cell.row)}:${String(cell.column)}`;
}

function findKeptPoint(
  blocks: ReadonlyArray<NoteBlock>,
  place: NotePoint,
  newIds: ReadonlyMap<string, string>,
): NotePoint | undefined {
  const point = { ...place, blockId: newIds.get(place.blockId) ?? place.blockId };
  const block = blocks.find((candidate) => candidate.id === point.blockId);
  if (block === undefined) return undefined;
  const isInTable = block.kind === "table";
  if (isInTable !== (point.cell !== undefined)) return endOf(block);
  if (isInTable) {
    const cell = block.rows?.[point.cell!.row]?.[point.cell!.column];
    if (cell === undefined) return endOf(block);
    const cellEnd = countCharacters(cell);
    return point.offset <= cellEnd ? point : { ...point, offset: cellEnd };
  }
  const end = endOf(block).offset;
  return point.offset <= end ? point : { ...point, offset: end };
}

/** Keeps the selection on the same words after another window edits the note. */
export function keepSelection(
  blocks: ReadonlyArray<NoteBlock>,
  selection: NoteSelection,
  newIds: ReadonlyMap<string, string>,
): NoteSelection {
  const anchor = findKeptPoint(blocks, selection.anchor, newIds);
  const focus = findKeptPoint(blocks, selection.focus, newIds);
  if (anchor !== undefined && focus !== undefined) return { anchor, focus };
  return caretAt(focus ?? anchor ?? startOf(blocks[0]!));
}

/** Opens the lines of a note with the caret before the first word. */
export function openState(blocks: ReadonlyArray<NoteBlock>): NoteState {
  const lines = withLastLine(blocks);
  return { blocks: lines, selection: caretAt(startOf(lines[0]!)) };
}

/** Finds which empty line has the caret and which whole-line pictures or files are selected. */
export function describeLineMarks(state: NoteState):
  | {
      readonly current: string | undefined;
      readonly selectedWhole: ReadonlySet<string>;
    }
  | undefined {
  const range = readRange(state);
  if (range === undefined) return undefined;
  const lines = state.blocks.slice(range.first, range.last + 1);
  const isEmptyLine = lines[0]?.kind === "text" && lines[0].spans.length === 0;
  const current = isCollapsed(state.selection) && isEmptyLine ? lines[0]?.id : undefined;
  const whole = isCollapsed(state.selection) ? [] : lines.filter(isWholeBlock);
  return { current, selectedWhole: new Set(whole.map((block) => block.id)) };
}
