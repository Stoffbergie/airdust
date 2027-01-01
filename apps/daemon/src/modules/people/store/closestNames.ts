import { countAllowedTypos, editDistance } from "../../search/SearchSpelling.ts";
import { foldText } from "../../search/searchText.ts";

/** A name that can be meant, ready to compare. */
export interface KnownName {
  readonly name: string;
  readonly foldedName: string;
}

/** A name that is almost what was asked for. */
export interface CloseName<Named> {
  readonly named: Named;
  /** How many of the words that were asked for are not in the name, even with typos. */
  readonly missing: number;
  readonly typos: number;
}

function splitWords(folded: string): ReadonlyArray<string> {
  return folded.split(" ").filter(Boolean);
}

/** Whether somebody has a name with all these words in it, spelt like this. */
export function isKnownName(asked: string, all: ReadonlyArray<KnownName>): boolean {
  const words = splitWords(foldText(asked));
  return all.some(({ foldedName }) => {
    const nameWords = splitWords(foldedName);
    return words.every((word) => nameWords.some((one) => one.startsWith(word)));
  });
}

interface AskedWord {
  readonly word: string;
  /** Each letter in it once. */
  readonly letters: ReadonlyArray<string>;
  readonly allowed: number;
}

/** Whether a word can be another with this many typos, as far as its length and letters tell. */
function canBeTypo({ word, letters, allowed }: AskedWord, nameWord: string): boolean {
  if (Math.abs(nameWord.length - word.length) > allowed) return false;
  let absent = 0;
  for (const letter of letters) {
    if (!nameWord.includes(letter)) absent += 1;
  }
  return absent <= allowed;
}

/**
 * Makes a counter of the typos between a word and a word of a name, without a limit when it is
 * another word. Another number is never a typo. Many people share a name, so it counts each once.
 */
function makeTypoCounter(word: string): (nameWord: string) => number {
  const counted = new Map<string, number>();
  const isNumber = /\d/.test(word);
  const allowed = countAllowedTypos(word);
  const asked = { word, letters: [...new Set(word)], allowed };
  const count = (nameWord: string): number => {
    if (isNumber) return nameWord === word ? 0 : Infinity;
    if (nameWord.startsWith(word)) return 0;
    if (!canBeTypo(asked, nameWord)) return Infinity;
    const typos = editDistance(word, nameWord);
    return typos <= allowed ? typos : Infinity;
  };
  return (nameWord) => {
    const typos = counted.get(nameWord) ?? count(nameWord);
    counted.set(nameWord, typos);
    return typos;
  };
}

/** Finds the names that share a word with what was asked for, give or take a typo, closest first. */
export function findCloseNames<Named extends KnownName>(
  asked: string,
  all: ReadonlyArray<Named>,
): ReadonlyArray<CloseName<Named>> {
  const counters = splitWords(foldText(asked)).map(makeTypoCounter);
  return all
    .map((named) => {
      const nameWords = splitWords(named.foldedName);
      const typos = counters
        .map((countTypos) => Math.min(...nameWords.map(countTypos)))
        .filter(Number.isFinite);
      const sum = typos.reduce((total, count) => total + count, 0);
      return { named, missing: counters.length - typos.length, typos: sum };
    })
    .filter(({ missing }) => missing < counters.length)
    .toSorted((a, b) => a.missing - b.missing || a.typos - b.typos);
}
