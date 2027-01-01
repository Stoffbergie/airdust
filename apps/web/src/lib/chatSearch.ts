/** Letters and digits as wide as a Chinese character, which are the same ones. */
const FULL_WIDTH = /[\uff01-\uff5e]/g;
/** Accents, and what says whether a symbol is drawn in colour. */
const UNTOLD_MARKS = /[\u0300-\u036f\ufe0e\ufe0f]/g;
/** Marks belong to the letter they are on, and one on a symbol is no word. */
const WORDS = /[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu;

function foldText(text: string): string {
  const narrow = text.replace(FULL_WIDTH, (sign) => sign.normalize("NFKC"));
  return narrow.normalize("NFD").replace(UNTOLD_MARKS, "").toLowerCase();
}

function splitWords(text: string): ReadonlyArray<string> {
  return text.match(WORDS) ?? [];
}

/** What was typed as the words to look for, or as it is without any words, such as for an emoji. */
export function splitTypedWords(query: string): ReadonlyArray<string> {
  const words = splitWords(query);
  return words.length > 0 ? words : [query.trim()];
}

/** The words of a text without capitals and accents. */
export function foldWords(text: string): ReadonlyArray<string> {
  return splitWords(foldText(text));
}

/** Whether every typed word starts one of these words, when both are folded already. */
export function matchesFoldedWords(
  words: ReadonlyArray<string>,
  typedWords: ReadonlyArray<string>,
): boolean {
  return typedWords.every((typed) => words.some((word) => word.startsWith(typed)));
}

/**
 * Whether every typed word starts a word of the text, in any order. Without any words, such as for
 * an emoji, the text has to have it somewhere.
 */
export function matchesWordStarts(text: string, query: string): boolean {
  const typedWords = foldWords(query);
  if (typedWords.length === 0) return foldText(text).includes(foldText(query.trim()));
  return matchesFoldedWords(foldWords(text), typedWords);
}

/** Finds people by how any of their names start, in any order. */
export function findPeople<Person extends { readonly name: string }>(
  people: ReadonlyArray<Person>,
  query: string,
): ReadonlyArray<Person> {
  return people.filter(({ name }) => matchesWordStarts(name, query));
}
