import type { NoteSpan } from "@airdust/contracts";

import { isItemSpan } from "../insert/noteItemLinks.ts";

export type SpanFormat = "bold" | "italic" | "underline" | "strike" | "highlight";
export type NoteSpans = ReadonlyArray<NoteSpan>;

const FORMATS: ReadonlyArray<SpanFormat> = ["bold", "italic", "underline", "strike", "highlight"];

/** Drops the formats that are off, so spans that look the same are the same. */
function tidySpan(span: NoteSpan): NoteSpan {
  const formats = Object.fromEntries(
    FORMATS.filter((format) => span[format] === true).map((format) => [format, true]),
  );
  return {
    text: span.text,
    ...formats,
    ...(span.href === undefined ? {} : { href: span.href }),
  };
}

function looksLike(a: NoteSpan, b: NoteSpan): boolean {
  return (
    a.href === b.href && FORMATS.every((format) => (a[format] === true) === (b[format] === true))
  );
}

/** Joins words that look the same, and leaves out empty ones. Two linked items stay two. */
export function joinSpans(spans: NoteSpans): Array<NoteSpan> {
  const joined: Array<NoteSpan> = [];
  for (const span of spans) {
    const last = joined.at(-1);
    if (span.text === "") continue;
    if (last !== undefined && looksLike(last, span) && !isItemSpan(span)) {
      joined[joined.length - 1] = { ...last, text: last.text + span.text };
    } else {
      joined.push(tidySpan(span));
    }
  }
  return joined;
}

export function countCharacters(spans: NoteSpans): number {
  return spans.reduce((sum, span) => sum + span.text.length, 0);
}

export function readCharacters(spans: NoteSpans): string {
  return spans.map((span) => span.text).join("");
}

/** Takes the words between two places. */
export function sliceSpans(spans: NoteSpans, from: number, to = Infinity): Array<NoteSpan> {
  let start = 0;
  const slice = spans.map((span) => {
    const text = span.text.slice(Math.max(0, from - start), Math.max(0, to - start));
    start += span.text.length;
    return { ...span, text };
  });
  return joinSpans(slice);
}

/** Puts other words in the place of the ones between two places. */
export function replaceSpans(
  spans: NoteSpans,
  range: { readonly from: number; readonly to: number },
  added: NoteSpans,
): Array<NoteSpan> {
  return joinSpans([...sliceSpans(spans, 0, range.from), ...added, ...sliceSpans(spans, range.to)]);
}

/** Describes how the character before a place looks, which is how text typed there looks too. */
export function readFormatAt(spans: NoteSpans, offset: number): Omit<NoteSpan, "text"> {
  const [before] = sliceSpans(spans, offset - 1, offset);
  const [after] = sliceSpans(spans, offset, offset + 1);
  if (before === undefined) return {};
  const { text: _text, href, ...format } = before;
  const isInLink = href !== undefined && after?.href === href && !isItemSpan(before);
  return isInLink ? { ...format, href } : format;
}
