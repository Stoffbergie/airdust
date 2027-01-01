import type { NoteBlock, NoteBlockKind } from "@airdust/contracts";

import {
  countCharacters,
  joinSpans,
  type NoteSpans,
  readCharacters,
  sliceSpans,
} from "../editor/spanEdits.ts";
import {
  changeKind,
  createBlock,
  isTextLine,
  type NotePoint,
  type NoteState,
  readSelectedLines,
  replaceBlocks,
} from "../noteState.ts";

/** Kinds that hold several lines of text in one block. */
const JOINED_KINDS: ReadonlySet<NoteBlockKind> = new Set(["code", "quote"]);

interface MappedPiece {
  readonly from: number;
  readonly to: number;
  readonly targetId: string;
  readonly shift: number;
}

function splitLines(
  spans: NoteSpans,
): Array<{ readonly spans: NoteSpans; readonly from: number; readonly to: number }> {
  let start = 0;
  return readCharacters(spans)
    .split("\n")
    .map((line) => {
      const from = start;
      start += line.length + 1;
      return { spans: sliceSpans(spans, from, from + line.length), from, to: from + line.length };
    });
}

/** Makes lines of their own of code or a quote that becomes something else. */
function toLines(
  block: NoteBlock,
  kind: NoteBlockKind,
  piecesByBlock: Map<string, Array<MappedPiece>>,
): ReadonlyArray<NoteBlock> {
  if (!isTextLine(block)) {
    piecesByBlock.set(block.id, [{ from: 0, to: Infinity, targetId: block.id, shift: 0 }]);
    return [block];
  }
  if (block.kind === kind || !JOINED_KINDS.has(block.kind)) {
    const changed = block.kind === kind ? block : changeKind(block, kind);
    piecesByBlock.set(block.id, [{ from: 0, to: Infinity, targetId: changed.id, shift: 0 }]);
    return [changed];
  }
  const parts = splitLines(block.spans);
  const created = parts.map((part, index) =>
    index === 0 ? changeKind({ ...block, spans: part.spans }, kind) : createBlock(kind, part.spans),
  );
  piecesByBlock.set(
    block.id,
    parts.map((part, index) => ({
      from: part.from,
      to: part.to,
      targetId: created[index]!.id,
      shift: -part.from,
    })),
  );
  return created;
}

interface JoinedTarget {
  readonly targetId: string;
  readonly delta: number;
}

function joinLines(
  lines: ReadonlyArray<NoteBlock>,
  kind: NoteBlockKind,
): {
  readonly blocks: Array<NoteBlock>;
  readonly joinedInto: ReadonlyMap<string, JoinedTarget>;
} {
  const blocks: Array<NoteBlock> = [];
  const joinedInto = new Map<string, JoinedTarget>();
  let runHead: NoteBlock | undefined;
  let runSpans: Array<NoteBlock["spans"][number]> = [];
  let runLength = 0;
  let hasJoined = false;
  const flushRun = () => {
    if (runHead === undefined) return;
    blocks.push(hasJoined ? { ...runHead, spans: joinSpans(runSpans) } : runHead);
    runHead = undefined;
    runSpans = [];
    runLength = 0;
    hasJoined = false;
  };
  for (const line of lines) {
    if (line.kind !== kind) {
      flushRun();
      blocks.push(line);
      continue;
    }
    if (runHead === undefined) {
      runHead = line;
      runSpans = [...line.spans];
      runLength = countCharacters(line.spans);
      continue;
    }
    hasJoined = true;
    joinedInto.set(line.id, { targetId: runHead.id, delta: runLength + 1 });
    runSpans.push({ text: "\n" }, ...line.spans);
    runLength += 1 + countCharacters(line.spans);
  }
  flushRun();
  return { blocks, joinedInto };
}

function withoutFormats(block: NoteBlock): NoteBlock {
  return block.kind === "code"
    ? { ...block, spans: joinSpans([{ text: readCharacters(block.spans) }]) }
    : block;
}

function mapPoint(
  point: NotePoint,
  piecesByBlock: ReadonlyMap<string, ReadonlyArray<MappedPiece>>,
  joinedInto: ReadonlyMap<string, JoinedTarget>,
): NotePoint {
  const pieces = piecesByBlock.get(point.blockId);
  if (pieces === undefined || pieces.length === 0) return point;
  const piece =
    pieces.find((item) => point.offset >= item.from && point.offset <= item.to) ?? pieces.at(-1)!;
  const joined = joinedInto.get(piece.targetId);
  const targetId = joined?.targetId ?? piece.targetId;
  const offset = Math.max(0, point.offset + piece.shift + (joined?.delta ?? 0));
  return { ...point, blockId: targetId, offset };
}

/** Turns every selected line into another kind. Tables, pictures and files stay what they are. */
export function turnInto(state: NoteState, kind: NoteBlockKind): NoteState {
  const range = readSelectedLines(state);
  if (range === undefined) return state;
  const piecesByBlock = new Map<string, Array<MappedPiece>>();
  const lines = range.blocks.flatMap((block) => toLines(block, kind, piecesByBlock));
  const { blocks: joined, joinedInto } = JOINED_KINDS.has(kind)
    ? joinLines(lines, kind)
    : { blocks: lines, joinedInto: new Map<string, JoinedTarget>() };
  const untouched = new Set(range.blocks);
  const turned = joined.map((line) => (untouched.has(line) ? line : withoutFormats(line)));
  const isUnchanged =
    turned.length === range.blocks.length &&
    turned.every((line, index) => line === range.blocks[index]);
  if (isUnchanged) return state;
  return {
    blocks: replaceBlocks(state.blocks, range, turned),
    selection: {
      anchor: mapPoint(state.selection.anchor, piecesByBlock, joinedInto),
      focus: mapPoint(state.selection.focus, piecesByBlock, joinedInto),
    },
  };
}
