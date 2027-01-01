import { indent } from "./plainLines.ts";

const FIRST_LENGTH = 2500;
const NEXT_LENGTH = 10_000;
const HALF_CHARACTER_AT_END = /[\uD800-\uDBFF]$/;

/** Which part of a text to give: from where on, and up to where it is worth giving unasked. */
export interface TextPart {
  readonly offset?: number | undefined;
  readonly usualEnd?: number | undefined;
  readonly length?: number | undefined;
}

/** Writes one part of a long text, and how to get the rest of it by the short id of what it is in. */
export function writeTextPart(text: string, shortId: string, part: TextPart = {}): string {
  const { offset = 0, usualEnd = text.length } = part;
  const length = part.length ?? (offset === 0 ? FIRST_LENGTH : NEXT_LENGTH);
  const end = offset === 0 ? Math.min(usualEnd, length) : offset + length;
  const shown = text.slice(offset, end).replace(HALF_CHARACTER_AT_END, "");
  const nextOffset = offset + shown.length;
  if (nextOffset >= text.length) return indent(shown);
  const isAllNew = offset === 0 && end === usualEnd;
  const rest = isAllNew
    ? "repeats earlier mails"
    : `${String(text.length - nextOffset)} more letters`;
  return `${indent(shown)}\n[${rest}: open "${shortId}@${String(nextOffset)}"]`;
}
