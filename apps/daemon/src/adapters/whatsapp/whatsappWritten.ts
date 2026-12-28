import type { WrittenSpan, WrittenText } from "@airdust/contracts";
import { markWords } from "@airdust/shared/writtenText";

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

function groupBy(spans: Spans, read: (span: WrittenSpan) => unknown): ReadonlyArray<Spans> {
  const groups: Array<Array<WrittenSpan>> = [];
  for (const span of spans) {
    const group = groups.at(-1);
    if (group?.[0] !== undefined && read(group[0]) === read(span)) group.push(span);
    else groups.push([span]);
  }
  return groups;
}

/** Whether two spans are one word where they meet. The address of a link stands behind its words. */
function isOneWord(left: WrittenSpan | undefined, right: WrittenSpan | undefined): boolean {
  if (left === undefined || right === undefined) return false;
  if (left.href !== undefined && left.href !== right.href) return false;
  return ENDS_IN_WORD_RE.test(left.text) && STARTS_IN_WORD_RE.test(right.text);
}

/** Whether some words of a line start or end inside a word. WhatsApp shows signs around those. */
function isPartOfWord(line: Spans, words: Spans): boolean {
  const start = line.findIndex((span) => span === words[0]);
  const end = start + words.length;
  return isOneWord(line[start - 1], line[start]) || isOneWord(line[end - 1], line[end]);
}

/** Puts signs around the bold and italic words of a line, where WhatsApp takes them as such. */
function toMarkedText(line: Spans, spans: Spans, [next, ...others] = MARKS): string {
  if (next === undefined) return joinText(spans);
  return groupBy(spans, (span) => span[next.look] === true)
    .map((words) => {
      const marked = toMarkedText(line, words, others);
      const hasLook = words[0]?.[next.look] === true;
      return hasLook && !isPartOfWord(line, words) ? markWords(marked, next.sign) : marked;
    })
    .join("");
}

/**
 * Writes the address of a link once behind all its words, or alone when those are the address. No
 * sign may stand inside an address, because it would lead somewhere else.
 */
function toMarkedLine(line: Spans): string {
  return groupBy(line, ({ href }) => href)
    .map((part) => {
      const href = part[0]?.href;
      if (href !== undefined && joinText(part) === href) return href;
      const marked = toMarkedText(line, part);
      return href === undefined ? marked : `${marked} (${href})`;
    })
    .join("");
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
  throw new Error(`WhatsApp takes ${most} characters in one message. This one has ${given}.`);
}
