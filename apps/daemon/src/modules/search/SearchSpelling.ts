import type { DatabaseSync } from "node:sqlite";

import { toPartitionTableName } from "@airdust/shared/accounts/accountKey";

import { sqlAll } from "../../store/queryRows.ts";
import { foldText, type SearchTerm } from "./searchText.ts";

const MIN_CORRECTABLE_LENGTH = 4;
const TWO_TYPO_LENGTH = 8;

function isSwap(a: string, b: string, i: number, j: number): boolean {
  return i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1];
}

/** Counts typos between two words. Two swapped letters are one typo. */
export function editDistance(a: string, b: string): number {
  let beforePrevious: Array<number> = [];
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const substitution = (previous[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1);
      const swap = isSwap(a, b, i, j) ? (beforePrevious[j - 2] ?? 0) + 1 : substitution;
      current.push(Math.min(substitution, swap, (previous[j] ?? 0) + 1, (current[j - 1] ?? 0) + 1));
    }
    beforePrevious = previous;
    previous = current;
  }
  return previous[b.length] ?? a.length;
}

/** How many typos a word can have and still be read as another one. */
export function countAllowedTypos(word: string): number {
  if (word.length < MIN_CORRECTABLE_LENGTH) return 0;
  return word.length >= TWO_TYPO_LENGTH ? 2 : 1;
}

function listIndexedWords(db: DatabaseSync, seq: number, firstLetter: string): Array<string> {
  const bodyTable = toPartitionTableName("body", seq);
  const vocabTable = `${bodyTable}_words`;
  db.exec(
    `CREATE VIRTUAL TABLE IF NOT EXISTS temp.${vocabTable} USING fts5vocab(main, ${bodyTable}, row)`,
  );
  return sqlAll<{ readonly term: string }>(
    db,
    `SELECT term FROM temp.${vocabTable} WHERE term >= ? AND term < ?`,
    firstLetter,
    `${firstLetter}\u{10ffff}`,
  ).map((row) => row.term);
}

/** Replaces words that begin no word in the account with the closest indexed spelling. */
export function correctSpelling(
  db: DatabaseSync,
  seq: number,
  terms: ReadonlyArray<SearchTerm>,
): Array<SearchTerm> | undefined {
  const corrected: Array<SearchTerm> = [];
  for (const term of terms) {
    const word = foldText(term.text);
    if (term.isPhrase || word.length < MIN_CORRECTABLE_LENGTH || !/^[\p{L}]+$/u.test(word)) {
      corrected.push(term);
      continue;
    }
    const indexedWords = listIndexedWords(db, seq, word.charAt(0));
    if (indexedWords.some((candidate) => candidate.startsWith(word))) {
      corrected.push(term);
      continue;
    }
    const allowedTypos = countAllowedTypos(word);
    const closest = indexedWords
      .filter((candidate) => Math.abs(candidate.length - word.length) <= allowedTypos)
      .map((candidate) => ({ candidate, distance: editDistance(word, candidate) }))
      .filter((entry) => entry.distance <= allowedTypos)
      .sort((a, b) => a.distance - b.distance)[0];
    if (closest === undefined) return undefined;
    corrected.push({ text: closest.candidate, isPhrase: false });
  }
  return corrected;
}
