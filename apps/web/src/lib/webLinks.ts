const WEB_ADDRESS_RE = /https?:\/\/(?:(?!\]\()[^\s<>"])+/gi;
const ENDS_SENTENCE = new Set([".", ",", ";", ":", "!", "?", "'", "’", "”", ")", "]", "*"]);

/** A piece of plain text, with where it leads when it is a web address. */
export interface TextPiece {
  readonly text: string;
  readonly start: number;
  readonly href?: string | undefined;
}

/** Leaves out the punctuation of the sentence around an address, but not a bracket it opened. */
function trimAddress(found: string): string {
  let unopened = found.split(")").length - found.split("(").length;
  let end = found.length;
  while (ENDS_SENTENCE.has(found.charAt(end - 1))) {
    if (found.charAt(end - 1) === ")") {
      if (unopened <= 0) break;
      unopened -= 1;
    }
    end -= 1;
  }
  return found.slice(0, end);
}

/** Splits plain text into web addresses and the text between them. */
export function splitWebLinks(text: string): ReadonlyArray<TextPiece> {
  const pieces: Array<TextPiece> = [];
  let end = 0;
  for (const match of text.matchAll(WEB_ADDRESS_RE)) {
    const href = trimAddress(match[0]);
    if (!URL.canParse(href)) continue;
    if (match.index > end) pieces.push({ text: text.slice(end, match.index), start: end });
    pieces.push({ text: href, start: match.index, href });
    end = match.index + href.length;
  }
  if (end < text.length) pieces.push({ text: text.slice(end), start: end });
  return pieces;
}
