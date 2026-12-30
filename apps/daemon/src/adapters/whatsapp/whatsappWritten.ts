import type { WrittenSpan, WrittenText } from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/knownFailure";
import { groupNeighbours, markWords } from "@airdust/shared/writtenText";

const LINE_MARKS = { text: "", item: "- ", quote: "> " } as const;
const MAX_LENGTH = 65_536;

type Spans = ReadonlyArray<WrittenSpan>;

interface Mark {
  readonly look: "bold" | "italic";
  readonly sign: string;
}

const MARKS: ReadonlyArray<Mark> = [
  { look: "bold", sign: "*" },
  { look: "italic", sign: "_" },
];
const STARTS_IN_WORD_RE = /^[\p{L}\p{N}]/u;
const ENDS_IN_WORD_RE = /[\p{L}\p{N}]$/u;

function joinText(spans: Spans): string {
  return spans.map(({ text }) => text).join("");
}

/** Whether two spans are apart where they meet. The address of a link stands behind its words. */
function isApart(left: WrittenSpan | undefined, right: WrittenSpan | undefined): boolean {
  if (left === undefined || right === undefined) return true;
  return left.href !== undefined && left.href !== right.href;
}

/** Whether signs around some words of a line would touch a word, where WhatsApp shows them. */
function touchesWord(line: Spans, words: Spans): boolean {
  const start = line.findIndex((span) => span === words[0]);
  const [before, first] = [line[start - 1], line[start]];
  const [last, after] = [line[start + words.length - 1], line[start + words.length]];
  const opensAtWord = ENDS_IN_WORD_RE.test(before?.text ?? "") && !/^\s/.test(first?.text ?? "");
  const closesAtWord = STARTS_IN_WORD_RE.test(after?.text ?? "") && !/\s$/.test(last?.text ?? "");
  return (opensAtWord && !isApart(before, first)) || (closesAtWord && !isApart(last, after));
}

/** Puts signs around the bold and italic words of a line, where WhatsApp takes them as such. */
function toMarkedText(line: Spans, spans: Spans, [next, ...others] = MARKS): string {
  if (next === undefined) return joinText(spans);
  return groupNeighbours(spans, (span) => span[next.look] === true)
    .map((words) => {
      const marked = toMarkedText(line, words, others);
      const hasLook = words[0]?.[next.look] === true;
      return hasLook && !touchesWord(line, words) ? markWords(marked, next.sign) : marked;
    })
    .join("");
}

/**
 * Writes the address of a link once behind all its words, or alone when those are the address. No
 * sign may stand inside an address, because it would lead somewhere else.
 */
function toMarkedLine(line: Spans): string {
  return groupNeighbours(line, ({ href }) => href)
    .map((part) => {
      const href = part[0]?.href;
      if (href !== undefined && joinText(part) === href) return href;
      const marked = toMarkedText(line, part);
      return href === undefined ? marked : `${marked} (${href})`;
    })
    .join("");
}

/** Takes the looks off words that WhatsApp would show plain. */
function toShownLooks(line: Spans, spans: Spans, [next, ...others] = MARKS): Spans {
  if (next === undefined) return spans;
  return groupNeighbours(spans, (span) => span[next.look] === true).flatMap((words) => {
    const shown = toShownLooks(line, words, others);
    const isLost = words[0]?.[next.look] === true && touchesWord(line, words);
    return isLost ? shown.map((span) => ({ ...span, [next.look]: undefined })) : shown;
  });
}

/**
 * Leaves out of a message what WhatsApp cannot show, so that it can be looked at the way it
 * arrives: nothing is underlined, no part of a word is bold or italic, and the address of a link
 * stands behind its words.
 */
export function toWhatsAppWritten(written: WrittenText): WrittenText {
  return written.map((line) => ({
    ...line,
    spans: groupNeighbours(line.spans, ({ href }) => href).flatMap((part) => {
      const href = part[0]?.href;
      const words = toShownLooks(line.spans, part).map(({ text, bold, italic }) => ({
        text,
        bold,
        italic,
      }));
      if (href === undefined) return words;
      return joinText(part) === href ? [{ text: href }] : [...words, { text: ` (${href})` }];
    }),
  }));
}

/** Writes a message with the signs WhatsApp itself uses for bold, italic, lists and quotes. */
export function toWhatsAppText(written: WrittenText): string {
  return written
    .map(({ kind, spans }) => `${LINE_MARKS[kind]}${toMarkedLine(spans)}`)
    .join("\n")
    .trim();
}

/** Refuses what WhatsApp would refuse, while its text is still in the box it was written in. */
export function requireWhatsAppLength(written: WrittenText): void {
  const { length } = toWhatsAppText(written);
  if (length <= MAX_LENGTH) return;
  const [most, given] = [MAX_LENGTH, length].map((count) => count.toLocaleString("en-US"));
  throw new KnownFailure(
    `WhatsApp takes ${most} characters in one message. This one has ${given}.`,
  );
}
