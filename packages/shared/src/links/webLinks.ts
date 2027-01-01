const ADDRESS_START_RE = /https?:\/\//gi;
const NOT_IN_ADDRESS_RE = /[\s<>"“”„‘’`]/;
const OPENING_BRACKET = new Map([
  [")", "("],
  ["]", "["],
  ["}", "{"],
]);
const ENDS_SENTENCE = new Set([".", ",", ";", ":", "!", "?", "'", "*"]);

/** A piece of plain text, with where it leads when it is a web address. */
export interface TextPiece {
  readonly text: string;
  readonly start: number;
  readonly href?: string | undefined;
}

/** Ends an address at a bracket it did not open, without the punctuation of the sentence. */
function findAddressEnd(text: string, start: number): number {
  const opened: Array<string> = [];
  let end = start;
  while (end < text.length) {
    const character = text.charAt(end);
    const opening = OPENING_BRACKET.get(character);
    if (NOT_IN_ADDRESS_RE.test(character)) break;
    if (opening !== undefined && opened.pop() !== opening) break;
    if ("([{".includes(character)) opened.push(character);
    end += 1;
  }
  if (text.charAt(start - 1) === "<" && text.charAt(end) === ">") return end;
  while (ENDS_SENTENCE.has(text.charAt(end - 1))) end -= 1;
  return end;
}

/** Splits plain text into web addresses and the text between them. */
export function splitWebLinks(text: string): ReadonlyArray<TextPiece> {
  const pieces: Array<TextPiece> = [];
  let written = 0;
  let searched = 0;
  for (const { index: start } of text.matchAll(ADDRESS_START_RE)) {
    if (start < searched) continue;
    searched = findAddressEnd(text, start);
    const href = text.slice(start, searched);
    if (!URL.canParse(href)) continue;
    if (start > written) pieces.push({ text: text.slice(written, start), start: written });
    pieces.push({ text: href, start, href });
    written = searched;
  }
  if (written < text.length) pieces.push({ text: text.slice(written), start: written });
  return pieces;
}
