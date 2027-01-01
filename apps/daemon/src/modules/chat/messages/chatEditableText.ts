import type { ChatBodyBlock, ChatTextSpan, WrittenLine, WrittenText } from "@airdust/contracts";
import { trimWritten } from "@airdust/shared/writing/writtenText";

const BULLET = /^• /;
const NUMBER = /^(\d{1,4})\. /;

type Line = ReadonlyArray<ChatTextSpan>;

/** Which marks at the start of a line are read as a list. */
interface ListReading {
  readonly bullets: boolean;
  readonly numbers: boolean;
}

const LIST_READINGS: ReadonlyArray<ListReading> = [
  { bullets: true, numbers: true },
  { bullets: true, numbers: false },
  { bullets: false, numbers: true },
  { bullets: false, numbers: false },
];

/** Finds the bullet or number that a line of a message starts with. */
function readMarker(
  [first]: Line,
  { bullets, numbers }: ListReading,
): Omit<WrittenLine, "spans"> & { readonly length: number } {
  const start = first?.text ?? "";
  const [bullet] = (bullets && BULLET.exec(start)) || [];
  if (bullet !== undefined) return { kind: "item", length: bullet.length };
  const [marker, number] = (numbers && NUMBER.exec(start)) || [];
  if (marker === undefined) return { kind: "text", length: 0 };
  return { kind: "number", number: Number(number), length: marker.length };
}

function toWrittenSpans(line: Line, markerLength = 0): WrittenLine["spans"] {
  return line
    .map(({ bold, italic, underline, href, personId, groupId, everyoneId, text }, index) => ({
      bold,
      italic,
      underline,
      href,
      mentionId: personId ?? groupId ?? everyoneId,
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

function toLines(block: ChatBodyBlock, reading: ListReading): WrittenText {
  return splitLines(block).map((line) => {
    if (block.kind === "quote") return { kind: "quote", spans: toWrittenSpans(line) };
    const { length, ...place } = readMarker(line, reading);
    return { ...place, spans: toWrittenSpans(line, length) };
  });
}

/**
 * Turns a message into text for the message box, which knows fewer kinds of formatting, without the
 * empty lines around it. A bullet or number may be a list or may be typed, so the text is given in
 * each way it can be read, with the most lists first. Whoever uses it has to find the one that
 * nothing of the message is missing from.
 */
export function listEditableTexts(
  blocks: ReadonlyArray<ChatBodyBlock>,
): ReadonlyArray<WrittenText> {
  return LIST_READINGS.map((reading) =>
    trimWritten(blocks.flatMap((block) => toLines(block, reading))),
  );
}
