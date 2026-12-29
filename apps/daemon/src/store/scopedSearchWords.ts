import { foldText, parseSearchTerms, type SearchTerm } from "./searchText.ts";

const QUESTION_WORDS = new Set(
  "a about an and any are at by can could d did do does for from had has have how i in is it ll m me my of on or please re s said say t tell that the there this to told ve was were what when where which who will with you".split(
    " ",
  ),
);
const MAX_WORDS_LEFT_OUT_IN_TURN = 6;

function writeQuery(terms: ReadonlyArray<SearchTerm>): string {
  return terms.map(({ text, isPhrase }) => (isPhrase ? `"${text}"` : text)).join(" ");
}

/** Leaves out the words that make a search a sentence, unless there are no others. */
export function dropQuestionWords(query: string): string {
  const terms = parseSearchTerms(query);
  const meaningful = terms.filter(
    ({ text, isPhrase }) =>
      isPhrase ||
      !foldText(text)
        .split(" ")
        .every((word) => QUESTION_WORDS.has(word)),
  );
  return meaningful.length === 0 ? query : writeQuery(meaningful);
}

/** A search with one word less, and the word that is not in it. */
export interface ShorterSearch {
  readonly query: string;
  readonly leftOut: string;
}

/** Lists the searches that leave out one of the first words, or none for a single word. */
export function listShorterSearches(query: string): ReadonlyArray<ShorterSearch> {
  const terms = parseSearchTerms(query);
  if (terms.length < 2) return [];
  return terms.slice(0, MAX_WORDS_LEFT_OUT_IN_TURN).map((leftOut) => ({
    query: writeQuery(terms.filter((term) => term !== leftOut)),
    leftOut: leftOut.text,
  }));
}
