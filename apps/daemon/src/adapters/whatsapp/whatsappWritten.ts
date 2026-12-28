import type { WrittenSpan, WrittenText } from "@airdust/contracts";
import { markWords } from "@airdust/shared/writtenText";

const LINE_MARKS = { text: "", item: "- ", quote: "> " } as const;
const MAX_LENGTH = 65_536;

function toMarkedText(text: string, { italic, bold }: WrittenSpan): string {
  const marked = italic === true ? markWords(text, "_") : text;
  return bold === true ? markWords(marked, "*") : marked;
}

function splitAtLinks(spans: ReadonlyArray<WrittenSpan>): ReadonlyArray<Array<WrittenSpan>> {
  const parts: Array<Array<WrittenSpan>> = [];
  for (const span of spans) {
    const part = parts.at(-1);
    if (part !== undefined && part[0]?.href === span.href) part.push(span);
    else parts.push([span]);
  }
  return parts;
}

/**
 * Writes the address of a link once behind all its words, or alone when those are the address. No
 * sign may stand inside an address, because it would lead somewhere else.
 */
function toMarkedLine(spans: ReadonlyArray<WrittenSpan>): string {
  return splitAtLinks(spans)
    .map((part) => {
      const href = part[0]?.href;
      if (href !== undefined && part.map(({ text }) => text).join("") === href) return href;
      const marked = part.map((span) => toMarkedText(span.text, span)).join("");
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
