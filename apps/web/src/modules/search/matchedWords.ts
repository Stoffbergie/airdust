interface TextPiece {
  readonly start: number;
  readonly text: string;
  readonly isMatched: boolean;
}

const INVISIBLE_CHARS = /[\u00ad\u200b-\u200d\u2060\ufeff]/gu;
const UNSPACED_SCRIPT_CHAR =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

/** Text without capitals and accents, and which character of the original each one came from. */
function foldWithPlaces(text: string) {
  let folded = "";
  const places: Array<number> = [];
  let place = 0;
  for (const character of text) {
    const plain = character
      .normalize("NFKC")
      .normalize("NFD")
      .replaceAll(/\p{M}/gu, "")
      .replaceAll(INVISIBLE_CHARS, "")
      .toLowerCase();
    for (let index = 0; index < plain.length; index += 1) places.push(place);
    folded += plain;
    place += character.length;
  }
  places.push(text.length);
  return { folded, places };
}

function codePointAtStart(text: string, index: number): string {
  if (index < 0 || index >= text.length) return "";
  return String.fromCodePoint(text.codePointAt(index) ?? 0);
}

function previousCodePoint(text: string, index: number): string {
  if (index <= 0) return "";
  const code = text.charCodeAt(index - 1);
  const start = index > 1 && code >= 0xdc00 && code <= 0xdfff ? index - 2 : index - 1;
  return String.fromCodePoint(text.codePointAt(start) ?? 0);
}

/** Extracts folded quoted terms from a typed search query so they match whole words only. */
export function extractExactWords(query: string): ReadonlySet<string> {
  const exact = new Set<string>();
  for (const match of query.matchAll(/"([^"]+)"/gu)) {
    const folded = foldWithPlaces(match[1] ?? "").folded.trim();
    if (folded !== "") exact.add(folded);
  }
  return exact;
}

function isBoundaryMatch(match: {
  readonly folded: string;
  readonly found: number;
  readonly end: number;
  readonly plainWord: string;
  readonly isExact: boolean;
  readonly allowMidWord: boolean;
}): boolean {
  const { folded, found, end, plainWord, isExact, allowMidWord } = match;
  if (allowMidWord && !isExact) return true;
  const firstChar = codePointAtStart(plainWord, 0);
  const prevChar = previousCodePoint(folded, found);
  const startsWord =
    UNSPACED_SCRIPT_CHAR.test(firstChar) ||
    UNSPACED_SCRIPT_CHAR.test(prevChar) ||
    !/[\p{L}\p{N}]/u.test(prevChar);
  if (!startsWord) return false;
  if (!isExact) return true;
  const lastChar = previousCodePoint(plainWord, plainWord.length);
  const nextChar = codePointAtStart(folded, end);
  return (
    UNSPACED_SCRIPT_CHAR.test(lastChar) ||
    UNSPACED_SCRIPT_CHAR.test(nextChar) ||
    !/[\p{L}\p{N}]/u.test(nextChar)
  );
}

function expandJoinedEnd(places: ReadonlyArray<number>, end: number): number {
  let endIndex = end;
  while (endIndex < places.length - 1 && places[endIndex] === places[endIndex - 1]) {
    endIndex += 1;
  }
  return endIndex;
}

function findStretches(
  text: string,
  words: ReadonlyArray<string>,
  options?: {
    readonly exactWords?: ReadonlySet<string> | undefined;
    readonly allowMidWord?: boolean | undefined;
  },
) {
  const { folded, places } = foldWithPlaces(text);
  const stretches: Array<{ start: number; end: number }> = [];
  const allowMidWord = options?.allowMidWord === true;
  for (const word of words) {
    const plainWord = foldWithPlaces(word).folded;
    if (plainWord === "") continue;
    const isExact = options?.exactWords?.has(plainWord) === true;
    let found = folded.indexOf(plainWord);
    while (found >= 0) {
      const end = found + plainWord.length;
      if (isBoundaryMatch({ folded, found, end, plainWord, isExact, allowMidWord })) {
        const endIndex = expandJoinedEnd(places, end);
        stretches.push({ start: places[found] ?? 0, end: places[endIndex] ?? text.length });
      }
      found = folded.indexOf(plainWord, end);
    }
  }
  return stretches.sort((a, b) => a.start - b.start);
}

/** Splits text where words that were looked for begin and end. */
export function splitMatchedWords(
  text: string,
  words: ReadonlyArray<string>,
  options?: {
    readonly exactWords?: ReadonlySet<string> | undefined;
    readonly allowMidWord?: boolean | undefined;
  },
): ReadonlyArray<TextPiece> {
  const pieces: Array<TextPiece> = [];
  let position = 0;
  const addPiece = (end: number, isMatched: boolean) => {
    if (end <= position) return;
    pieces.push({ start: position, text: text.slice(position, end), isMatched });
    position = end;
  };
  for (const { start, end } of findStretches(text, words, options)) {
    addPiece(start, false);
    addPiece(end, true);
  }
  addPiece(text.length, false);
  return pieces;
}
