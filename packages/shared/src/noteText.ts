import type { NoteBlock, NoteSpan } from "@airdust/contracts";

/** The words of a line, without how they look. */
export function spansToText(spans: ReadonlyArray<NoteSpan>): string {
  return spans.map((span) => span.text).join("");
}

function describeCell(spans: ReadonlyArray<NoteSpan>): string {
  return spansToText(spans)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .join(" ");
}

function findLineStart(block: NoteBlock, itemNumber: number): string {
  if (block.kind === "check") return block.isDone === true ? "☑ " : "☐ ";
  if (block.kind === "bullet") return "• ";
  return block.kind === "number" ? `${String(itemNumber)}. ` : "";
}

/** Writes one line as plain text, with its number, bullet or tick. */
export function blockToText(block: NoteBlock, itemNumber: number): string {
  if (block.rows !== undefined) {
    return block.rows.map((row) => row.map(describeCell).join(" | ")).join("\n");
  }
  if (block.file !== undefined) return `[${block.file.name}]`;
  const indentation = "  ".repeat(block.indent ?? 0);
  return indentation + findLineStart(block, itemNumber) + spansToText(block.spans);
}

/** Gives every numbered line its number, starting again after a line of another kind. */
export function numberItems(blocks: ReadonlyArray<NoteBlock>): Array<number> {
  const counts: Array<number> = [];
  return blocks.map((block) => {
    const indent = block.indent ?? 0;
    const itemNumber = block.kind === "number" ? (counts[indent] ?? 0) + 1 : 0;
    counts.length = indent;
    counts[indent] = itemNumber;
    return itemNumber;
  });
}

/** Writes a note as plain text, for search, for agents and for sending it to someone. */
export function blocksToText(blocks: ReadonlyArray<NoteBlock>): string {
  const itemNumbers = numberItems(blocks);
  return blocks.map((block, index) => blockToText(block, itemNumbers[index] ?? 0)).join("\n");
}

function findWords({ spans, rows }: NoteBlock): string {
  const text = rows === undefined ? spansToText(spans) : rows.flat().map(describeCell).join(" ");
  return text.replaceAll(/\s+/g, " ").trim();
}

/** What the list says about a note: its first open tick, or else its first words. */
export function summarizeBlocks(blocks: ReadonlyArray<NoteBlock>): {
  readonly snippet: string;
  readonly checklistDone: number;
  readonly checklistTotal: number;
} {
  const ticks = blocks.filter((block) => block.kind === "check");
  const lines = [...ticks.filter((tick) => tick.isDone !== true), ...blocks];
  const text = lines.map(findWords).find((words) => words !== "") ?? blocks[0]?.file?.name ?? "";
  return {
    snippet: text.slice(0, 140),
    checklistDone: ticks.filter((tick) => tick.isDone === true).length,
    checklistTotal: ticks.length,
  };
}
