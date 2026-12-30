import type { ChatBodyBlock, ChatTextSpan, WrittenLine, WrittenText } from "@airdust/contracts";
import { trimWritten } from "@airdust/shared/writtenText";

const BULLET = /^• /;
const NUMBER = /^(\d{1,3})\. /;

type Line = ReadonlyArray<ChatTextSpan>;

/** Finds the bullet or number that a line of a message starts with. */
function readMarker([first]: Line): Omit<WrittenLine, "spans"> & { readonly length: number } {
  const [bullet] = BULLET.exec(first?.text ?? "") ?? [];
  if (bullet !== undefined) return { kind: "item", length: bullet.length };
  const [marker, number] = NUMBER.exec(first?.text ?? "") ?? [];
  if (marker === undefined) return { kind: "text", length: 0 };
  return { kind: "number", number: Number(number), length: marker.length };
}

function toWrittenSpans(line: Line, markerLength = 0): WrittenLine["spans"] {
  return line
    .map(({ bold, italic, underline, href, personId: mentionId, text }, index) => ({
      bold,
      italic,
      underline,
      href,
      mentionId,
      text: index === 0 ? text.slice(markerLength) : text,
    }))
    .filter(({ text }) => text.length > 0);
}

function splitLines({ spans }: ChatBodyBlock): ReadonlyArray<Line> {
  const lines: Array<Array<ChatTextSpan>> = [[]];
  for (const span of spans) {
    span.text.split("\n").forEach((text, index) => {
      if (index > 0) lines.push([]);
      if (text.length > 0) lines.at(-1)?.push({ ...span, text });
    });
  }
  const isEmpty = (line: Line) => line.every(({ text }) => text.trim().length === 0);
  return lines.map((line) => (isEmpty(line) ? [] : line));
}

function toLines(block: ChatBodyBlock, readsLists: boolean): WrittenText {
  const kind = block.kind === "quote" ? "quote" : "text";
  return splitLines(block).map((line) => {
    if (kind === "quote" || !readsLists) return { kind, spans: toWrittenSpans(line) };
    const { length, ...place } = readMarker(line);
    return { ...place, spans: toWrittenSpans(line, length) };
  });
}

/**
 * Turns a message into text for the message box, which knows fewer kinds of formatting, without the
 * empty lines around it. A bullet or number may be a list or may be typed, so the text is given
 * with lists first and then without. Whoever uses it has to find the one that nothing of the
 * message is missing from.
 */
export function listEditableTexts(
  blocks: ReadonlyArray<ChatBodyBlock>,
): readonly [WrittenText, WrittenText] {
  const read = (readsLists: boolean) =>
    trimWritten(blocks.flatMap((block) => toLines(block, readsLists)));
  return [read(true), read(false)];
}
