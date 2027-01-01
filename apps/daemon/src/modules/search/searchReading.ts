import type { SearchPartKind, SearchResultKind } from "@airdust/contracts";

import { foldText, parseSearchTerms, type SearchTerm } from "./searchText.ts";
import {
  MAX_TIME_WORDS,
  readTimeWords,
  type SearchClock,
  type TimeRange,
} from "./searchTimeWords.ts";

const KIND_WORDS: ReadonlyArray<readonly [RegExp, SearchResultKind]> = [
  [/^(pdfs?|files?|attachments?|documents?)$/, "file"],
  [/^(e ?mails?|mails?)$/, "mail"],
  [/^(chats?|messages?)$/, "chat"],
  [/^(events?|meetings?|calls?)$/, "event"],
  [/^notes$/, "note"],
  [/^(reminders?|to ?dos?)$/, "reminder"],
  [/^people$/, "person"],
];
const SMALL_WORDS = /^(the|a|an|about|of|in|on|for|with|and|my|from|by|to|this|last)$/;
const WRITER_WORDS = /^(from|by)$/;
const PERSON_WORDS = /^(from|by|with)$/;

/** One typed word or quoted phrase and where it is in the text. */
interface TypedWord extends SearchTerm {
  readonly start: number;
  readonly end: number;
  readonly folded: string;
}

/** A stretch of the typed text and what it was read as. */
export interface SearchPart {
  readonly kind: SearchPartKind;
  readonly start: number;
  readonly end: number;
}

/** What the words of a search mean: who, when, which kind of thing, and the words to look for. */
export interface SearchReading {
  readonly parts: ReadonlyArray<SearchPart>;
  readonly words: ReadonlyArray<SearchTerm>;
  /** The name of someone, as it was typed. */
  readonly who: ReadonlyArray<SearchTerm>;
  /** Whether that person has to be the one who wrote it. */
  readonly isFromWho: boolean;
  readonly when: ReadonlyArray<TimeRange> | undefined;
  readonly kind: SearchResultKind | undefined;
  /** The ending a file has to have. */
  readonly extension: string | undefined;
}

/** Tells how many of these words, from the first one on, name someone. */
export type CountNameWords = (words: ReadonlyArray<string>) => number;

function splitWords(text: string): Array<TypedWord> {
  return Array.from(text.matchAll(/["\uFF02][^"\uFF02]+["\uFF02]|[^\s",\uFF02]+/gu)).flatMap(
    (match) => {
      const term = parseSearchTerms(match[0])[0];
      if (term === undefined) return [];
      const end = match.index + match[0].length;
      return [{ ...term, start: match.index, end, folded: foldText(term.text) }];
    },
  );
}

/** Marks words as read, so that each has one meaning only. */
class WordReader {
  readonly parts: Array<SearchPart> = [];
  private readonly words: ReadonlyArray<TypedWord>;
  private readonly taken = new Set<TypedWord>();
  private readonly sourceText: string;

  constructor(words: ReadonlyArray<TypedWord>, sourceText: string) {
    this.words = words;
    this.sourceText = sourceText;
  }

  /** The words not read yet. */
  left(): Array<TypedWord> {
    return this.words.filter((word) => !this.taken.has(word));
  }

  /** One untaken word or quoted phrase at `index`, or nothing. */
  at(index: number): TypedWord | undefined {
    const word = this.words[index];
    return word !== undefined && !this.taken.has(word) ? word : undefined;
  }

  /** Up to so many words in a row from one on, all without a meaning yet. */
  run(from: number, length: number): ReadonlyArray<TypedWord> {
    const words = this.words.slice(from, from + length);
    const end = words.findIndex((word) => word.isPhrase || this.taken.has(word));
    return end === -1 ? words : words.slice(0, end);
  }

  /** Like `run`, stopping before any comma in the original query. */
  runBeforeComma(from: number, length: number): ReadonlyArray<TypedWord> {
    const words = this.run(from, length);
    const commaBreak = words.findIndex((word, index) => {
      const prev = words[index - 1];
      return prev !== undefined && this.sourceText.slice(prev.end, word.start).includes(",");
    });
    return commaBreak === -1 ? words : words.slice(0, commaBreak);
  }

  take(kind: SearchPartKind, words: ReadonlyArray<TypedWord>): void {
    const [first, last] = [words[0], words.at(-1)];
    if (first === undefined || last === undefined) return;
    for (const word of words) this.taken.add(word);
    this.parts.push({ kind, start: first.start, end: last.end });
  }

  get count(): number {
    return this.words.length;
  }
}

function readWhen(reader: WordReader, clock: SearchClock): ReadonlyArray<TimeRange> | undefined {
  for (let from = 0; from < reader.count; from += 1) {
    for (let length = MAX_TIME_WORDS; length > 0; length -= 1) {
      const words = reader.run(from, length);
      if (words.length < length) continue;
      const when = readTimeWords(words.map((word) => word.folded).join(" "), clock);
      if (when === undefined) continue;
      reader.take("when", words);
      return when;
    }
  }
  return undefined;
}

function isKindWord(word: TypedWord): boolean {
  return !word.isPhrase && KIND_WORDS.some(([pattern]) => pattern.test(word.folded));
}

function matchKindPhrase(words: ReadonlyArray<TypedWord>): SearchResultKind | undefined {
  const joined = words.map((word) => word.folded).join(" ");
  return KIND_WORDS.find(([pattern]) => pattern.test(joined))?.[1];
}

function startsTimeAt(reader: WordReader, from: number, clock: SearchClock): boolean {
  const timeWords = reader.run(from, MAX_TIME_WORDS);
  return timeWords.some((_, index) => {
    const phrase = timeWords
      .slice(0, index + 1)
      .map((word) => word.folded)
      .join(" ");
    return readTimeWords(phrase, clock) !== undefined;
  });
}

function canBeUnknownWriter(
  reader: WordReader,
  from: number,
  first: TypedWord,
  clock: SearchClock,
) {
  return !isKindWord(first) && !startsTimeAt(reader, from, clock);
}

function matchCommaSpanName(
  fullWords: ReadonlyArray<TypedWord>,
  commaLength: number,
  countCommaNameWords?: CountNameWords,
): ReadonlyArray<TypedWord> {
  if (fullWords.length <= commaLength || countCommaNameWords === undefined) return [];
  const count = countCommaNameWords(fullWords.map((word) => word.folded));
  return count > commaLength ? fullWords.slice(0, count) : [];
}

function pickIntroducedName(
  reader: WordReader,
  from: number,
  options: {
    readonly isWriter: boolean;
    readonly clock: SearchClock;
    readonly countNameWords: CountNameWords;
    readonly countCommaNameWords?: CountNameWords | undefined;
  },
): ReadonlyArray<TypedWord> {
  const next = reader.at(from);
  if (next === undefined) return [];
  if (next.isPhrase) {
    return options.isWriter || options.countNameWords(next.folded.split(" ")) > 0 ? [next] : [];
  }
  const fullWords = reader.run(from, 4);
  const commaWords = reader.runBeforeComma(from, 4);
  const first = commaWords[0];
  if (first === undefined || SMALL_WORDS.test(first.folded)) return [];
  const commaSpan = matchCommaSpanName(fullWords, commaWords.length, options.countCommaNameWords);
  if (commaSpan.length > 0) return commaSpan;
  const knownCount = options.countNameWords(commaWords.map((word) => word.folded));
  if (knownCount > 0) return commaWords.slice(0, knownCount);
  if (!options.isWriter || !canBeUnknownWriter(reader, from, first, options.clock)) return [];
  return [first];
}

function readIntroducedWho(
  reader: WordReader,
  options: {
    readonly clock: SearchClock;
    readonly countNameWords: CountNameWords;
    readonly countCommaNameWords?: CountNameWords | undefined;
  },
) {
  for (let from = 1; from < reader.count; from += 1) {
    const before = reader.run(from - 1, 1)[0];
    if (before === undefined || !PERSON_WORDS.test(before.folded)) continue;
    const isWriter = WRITER_WORDS.test(before.folded);
    const name = pickIntroducedName(reader, from, { isWriter, ...options });
    if (name.length === 0) continue;
    reader.take("who", [before, ...name]);
    return { who: name, isFromWho: isWriter };
  }
  return undefined;
}

function readBareWho(reader: WordReader, countNameWords: CountNameWords) {
  for (let from = 0; from < reader.count; from += 1) {
    const words = reader.run(from, 4);
    if (SMALL_WORDS.test(words[0]?.folded ?? "")) continue;
    const name = words.slice(0, countNameWords(words.map((word) => word.folded)));
    if (name.length === 0) continue;
    reader.take("who", name);
    return { who: name, isFromWho: false };
  }
  return { who: [], isFromWho: false };
}

/** Reads one kind. More words for the same kind, as in "pdf files" or "to do", belong to it too. */
function readKind(reader: WordReader): Pick<SearchReading, "kind" | "extension"> {
  let chosen: SearchResultKind | undefined;
  let isPdf = false;
  for (let from = 0; from < reader.count; from += 1) {
    for (const length of [2, 1]) {
      const words = reader.run(from, length);
      if (words.length < length) continue;
      const kind = matchKindPhrase(words);
      if (kind === undefined || (chosen !== undefined && kind !== chosen)) continue;
      chosen = kind;
      if (words.some((word) => word.folded.startsWith("pdf"))) isPdf = true;
      reader.take("kind", words);
      break;
    }
  }
  return { kind: chosen, extension: isPdf ? "pdf" : undefined };
}

/** Reads who, when and which kind a search names. Every other word is looked for. */
export function readSearch(
  text: string,
  options: {
    readonly clock: SearchClock;
    readonly countNameWords: CountNameWords;
    readonly countCommaNameWords?: CountNameWords | undefined;
  },
): SearchReading {
  const typed = splitWords(text);
  const reader = new WordReader(typed, text);
  const introduced = readIntroducedWho(reader, options);
  const when = readWhen(reader, options.clock);
  const { who, isFromWho } = introduced ?? readBareWho(reader, options.countNameWords);
  const { kind, extension } = readKind(reader);
  const isOnlySmallWords = reader.parts.length === 0 && typed.every(isSmallWord);
  const words = isOnlySmallWords ? typed : reader.left().filter((word) => !isSmallWord(word));
  for (const word of words) reader.take("word", [word]);
  const parts = reader.parts.toSorted((a, b) => a.start - b.start);
  return { parts, words, who, isFromWho, when, kind, extension };
}

function isSmallWord(word: SearchTerm): boolean {
  return !word.isPhrase && SMALL_WORDS.test(foldText(word.text));
}

/** Whether a search has nothing but words such as "from" and "the". */
export function hasOnlySmallWords({ parts, words }: SearchReading): boolean {
  return parts.length === words.length && words.every(isSmallWord);
}
