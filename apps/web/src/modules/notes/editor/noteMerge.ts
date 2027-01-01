import type { NoteBlock, NoteSpan } from "@airdust/contracts";

import {
  createNoteId,
  keepSelection,
  type NoteState,
  withTypedLine,
  withoutLastLines,
} from "../noteState.ts";

/** The title and lines of a note, as one window has them. */
export interface NoteText {
  readonly title: string;
  readonly blocks: ReadonlyArray<NoteBlock>;
}

/** Both texts together. A line of `mine` that is there twice has a new id, given by its old one. */
export interface MergedText extends NoteText {
  readonly newIds: ReadonlyMap<string, string>;
}

interface NoteVersions {
  /** The text both windows started from. */
  readonly base: NoteText;
  readonly mine: NoteText;
  readonly theirs: NoteText;
}

function describeSpan(span: NoteSpan): unknown {
  const { text, bold, italic, underline, strike, highlight, href } = span;
  const formats = [bold, italic, underline, strike, highlight].map((format) => format === true);
  return [text, formats, href ?? null];
}

function describeWords({ spans, rows, file }: NoteBlock): string {
  const cells = rows?.map((row) => row.map((cell) => cell.map(describeSpan)));
  return JSON.stringify([spans.map(describeSpan), cells ?? null, file?.id ?? null]);
}

function describeStyle({ kind, isDone, indent }: NoteBlock): string {
  return JSON.stringify([kind, isDone === true, indent ?? 0]);
}

/** Tells whether two lines are the same to someone reading them. */
export function isSameLine(a: NoteBlock | undefined, b: NoteBlock | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  return (
    a === b || (describeStyle(a) === describeStyle(b) && describeWords(a) === describeWords(b))
  );
}

export function isSameText(a: NoteText, b: NoteText): boolean {
  return (
    a.title === b.title &&
    a.blocks.length === b.blocks.length &&
    a.blocks.every((block, index) => {
      const other = b.blocks[index];
      return block.id === other?.id && isSameLine(block, other);
    })
  );
}

type LineStyle = Pick<NoteBlock, "kind" | "isDone" | "indent">;

/** Finds how a line looks now. A tick set in one window and an indent from the other both stay. */
function joinStyle(base: NoteBlock | undefined, mine: NoteBlock, theirs: NoteBlock): LineStyle {
  if (base === undefined || describeStyle(mine) === describeStyle(base)) return theirs;
  if (mine.kind !== base.kind || theirs.kind !== base.kind) return mine;
  const hasMyTick = (mine.isDone === true) !== (base.isDone === true);
  const hasMyIndent = (mine.indent ?? 0) !== (base.indent ?? 0);
  return {
    kind: mine.kind,
    isDone: hasMyTick ? mine.isDone : theirs.isDone,
    indent: hasMyIndent ? mine.indent : theirs.indent,
  };
}

/** Joins one line that both windows have. A line with other words in both is kept twice. */
function joinLine(
  base: NoteBlock | undefined,
  mine: NoteBlock,
  theirs: NoteBlock,
): ReadonlyArray<NoteBlock> {
  const { kind, isDone, indent } = joinStyle(base, mine, theirs);
  const withStyle = (words: NoteBlock): NoteBlock => {
    const { isDone: _isDone, indent: _indent, ...line } = words;
    let blockKind = kind;
    if (words.rows !== undefined) blockKind = "table";
    else if (kind === "table") blockKind = words.kind;
    return {
      ...line,
      kind: blockKind,
      ...(isDone === undefined ? {} : { isDone }),
      ...(indent === undefined ? {} : { indent }),
    };
  };
  const before = base === undefined ? undefined : describeWords(base);
  const [myWords, theirWords] = [describeWords(mine), describeWords(theirs)];
  if (myWords === theirWords || myWords === before) return [withStyle(theirs)];
  if (theirWords === before) return [withStyle(mine)];
  return [withStyle(theirs), { ...withStyle(mine), id: createNoteId() }];
}

function byId(text: NoteText): ReadonlyMap<string, NoteBlock> {
  return new Map(text.blocks.map((block) => [block.id, block]));
}

/** Tells whether the lines that both texts have stand in another order. */
function isReordered(base: NoteText, other: NoteText): boolean {
  const otherIds = new Set(other.blocks.map((block) => block.id));
  const baseIds = new Set(base.blocks.map((block) => block.id));
  const before = base.blocks.filter((block) => otherIds.has(block.id));
  const after = other.blocks.filter((block) => baseIds.has(block.id));
  return before.some((block, index) => block.id !== after[index]?.id);
}

/** Puts the ids of both texts in one order, each new line behind the line it was typed after. */
function orderIds(main: NoteText, other: NoteText): ReadonlyArray<string> {
  const mainIds = new Set(main.blocks.map((block) => block.id));
  const addedAfter = new Map<string, Array<string>>();
  let above = "";
  for (const { id } of other.blocks) {
    if (mainIds.has(id)) {
      above = id;
      continue;
    }
    addedAfter.set(above, [...(addedAfter.get(above) ?? []), id]);
  }
  return [
    ...(addedAfter.get("") ?? []),
    ...main.blocks.flatMap(({ id }) => [id, ...(addedAfter.get(id) ?? [])]),
  ];
}

/**
 * Joins what two windows made of the same note, line by line. Nothing typed is dropped: a line that
 * one deleted and the other changed stays, and a line both changed is there twice. Of two new
 * titles this window's is kept.
 */
export function mergeNoteTexts({ base, mine, theirs }: NoteVersions): MergedText {
  const [baseById, mineById, theirsById] = [byId(base), byId(mine), byId(theirs)];
  const [main, other] = isReordered(base, mine) ? [mine, theirs] : [theirs, mine];
  const newIds = new Map<string, string>();
  const blocks = orderIds(main, other).flatMap((id) => {
    const [before, my, their] = [baseById.get(id), mineById.get(id), theirsById.get(id)];
    if (my !== undefined && their !== undefined) {
      const lines = joinLine(before, my, their);
      const [, second] = lines;
      if (second !== undefined) newIds.set(id, second.id);
      return lines;
    }
    const left = my ?? their;
    return left === undefined || isSameLine(before, left) ? [] : [left];
  });
  const title = mine.title === base.title ? theirs.title : mine.title;
  return { title, blocks, newIds };
}

/** Puts merged blocks into the editor state while keeping the caret in the same words. */
export function applyMergedText(
  state: NoteState,
  { blocks, newIds }: MergedText,
): NoteState | undefined {
  const shown = withoutLastLines(state.blocks);
  if (isSameText({ title: "", blocks }, { title: "", blocks: shown })) return undefined;
  const lines = withTypedLine(state, blocks);
  return { blocks: lines, selection: keepSelection(lines, state.selection, newIds) };
}
