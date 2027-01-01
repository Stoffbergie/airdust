import type { NoteBlock, NoteSpan, WrittenSpan, WrittenText } from "@airdust/contracts";
import { blockToText, numberItems } from "@airdust/shared/notes/noteText";

import type { NoteText } from "./noteMerge.ts";

type WrittenLine = WrittenText[number];

const SHARED_LINK_PATTERN = /^(?:https?|mailto):/i;

function toWrittenSpan({ text, bold, italic, underline, href }: NoteSpan): WrittenSpan {
  const isLinkForOthers = href !== undefined && SHARED_LINK_PATTERN.test(href);
  return { text, bold, italic, underline, ...(isLinkForOthers && { href }) };
}

/** Splits words at the line breaks in them. */
function splitLines(spans: ReadonlyArray<WrittenSpan>): Array<Array<WrittenSpan>> {
  const lines: Array<Array<WrittenSpan>> = [[]];
  for (const span of spans) {
    span.text.split("\n").forEach((text, index) => {
      if (index > 0) lines.push([]);
      if (text !== "") lines.at(-1)!.push({ ...span, text });
    });
  }
  return lines;
}

/** Writes a line in front of whose words stands what a message has no list for. */
function writeListLines(block: NoteBlock, itemNumber: number): ReadonlyArray<WrittenLine> {
  if (block.kind === "bullet" && (block.indent ?? 0) === 0) {
    return [{ kind: "item", spans: block.spans.map(toWrittenSpan) }];
  }
  const [first = [], ...rest] = splitLines(block.spans.map(toWrittenSpan));
  const start = blockToText({ ...block, spans: [] }, itemNumber);
  const pad = " ".repeat(start.length);
  return [
    { kind: "text", spans: [{ text: start }, ...first] },
    ...rest.map((spans): WrittenLine => ({
      kind: "text",
      spans: [{ text: pad }, ...spans],
    })),
  ];
}

function isHeading({ kind }: NoteBlock): boolean {
  return kind === "heading" || kind === "subheading";
}

function writeBlock(block: NoteBlock, itemNumber: number): ReadonlyArray<WrittenLine> {
  const { kind } = block;
  if (block.rows !== undefined || block.file !== undefined) {
    const lines = blockToText(block, itemNumber).split("\n");
    return lines.map((text) => ({ kind: "text", spans: [{ text }] }));
  }
  if (kind === "bullet" || kind === "number" || kind === "check") {
    return writeListLines(block, itemNumber);
  }
  const lines = splitLines(block.spans.map(toWrittenSpan));
  const pad = kind === "text" && (block.indent ?? 0) > 0 ? "  ".repeat(block.indent ?? 0) : "";
  return lines.map((spans) => {
    const styled = isHeading(block) ? spans.map((span) => ({ ...span, bold: true })) : spans;
    return {
      kind: kind === "quote" ? "quote" : "text",
      spans: pad === "" ? styled : [{ text: pad }, ...styled],
    };
  });
}

/** Writes the lines of a note as a message, which has fewer kinds of lines than a note. */
export function writeAsMessage(blocks: NoteText["blocks"]): WrittenText {
  const itemNumbers = numberItems(blocks);
  return blocks.flatMap((block, index) => {
    const lines = writeBlock(block, itemNumbers[index] ?? 0);
    const above = blocks[index - 1];
    const isApart = above === undefined || (above.kind === "text" && above.spans.length === 0);
    return isHeading(block) && !isApart ? [{ kind: "text", spans: [] }, ...lines] : lines;
  });
}
