import { foldText, parseSearchTerms, type SearchTerm } from "./searchText.ts";

const QUESTION_WORDS = new Set(
  "a about an and any are at by can could d did do does for from had has have how i in is it ll m me my of on or please re s said say t tell that the there this to told ve was were what when where which who will with you".split(
    " ",
  ),
);
/** What a question starts with. A search for a title can have such words further on. */
const FIRST_WORDS = new Set(
  "anything are did do does had has have how is was were what what's when where which who who's".split(
    " ",
  ),
);
/** What questions ask about that tells nothing apart: that something is new, or was answered. */
const ASKING_WORDS = new Set(
  "again already answer answered anyone anything back came change changed changes happened happening heard last latest need needs new now recent recently replied reply respond responded right since still urgent wait waiting waits write wrote yet".split(
    " ",
  ),
);
const MAX_WORDS_LEFT_OUT_IN_TURN = 6;

function writeQuery(terms: ReadonlyArray<SearchTerm>): string {
  return terms.map(({ text, isPhrase }) => (isPhrase ? `"${text}"` : text)).join(" ");
}

function leaveOut(query: string, isLeftOut: (word: string) => boolean): ReadonlyArray<SearchTerm> {
  return parseSearchTerms(query).filter(
    ({ text, isPhrase }) => isPhrase || !foldText(text).split(" ").every(isLeftOut),
  );
}

/** Leaves out the words that make a search a sentence, unless there are no others. */
export function dropQuestionWords(query: string): string {
  const meaningful = leaveOut(query, (word) => QUESTION_WORDS.has(word));
  return meaningful.length === 0 ? query : writeQuery(meaningful);
}

/** Whether a search is written as a question. */
export function isQuestion(query: string): boolean {
  const [first = "", next] = query.trim().toLowerCase().replaceAll("’", "'").split(/\s+/);
  return next !== undefined && FIRST_WORDS.has(first);
}

/** Gives what a question is about, such as the name in `did ann reply`. Can be nothing. */
export function findTopic(query: string): string {
  if (!isQuestion(query)) return query;
  return writeQuery(leaveOut(query, (word) => QUESTION_WORDS.has(word) || ASKING_WORDS.has(word)));
}

/** Whether a question names nothing to look for, such as `what needs me now`. */
export function asksForNews(query: string): boolean {
  return isQuestion(query) && findTopic(query) === "";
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
