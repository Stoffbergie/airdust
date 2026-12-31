const ACCENTS = /[\u0300-\u036f]/g;
/** What is between words. Marks belong to the letter they are on. */
export const WORD_GAP = /[^\p{L}\p{M}\p{N}]+/u;

function foldText(text: string): string {
  return text.normalize("NFD").replace(ACCENTS, "").toLowerCase();
}

function splitWords(text: string): ReadonlyArray<string> {
  return foldText(text)
    .split(WORD_GAP)
    .filter((word) => word !== "");
}

/**
 * Whether every typed word starts a word of the text, in any order. Without any words, such as for
 * an emoji, the text has to have it somewhere.
 */
export function matchesWordStarts(text: string, query: string): boolean {
  const words = splitWords(text);
  const typedWords = splitWords(query);
  if (typedWords.length === 0) return foldText(text).includes(foldText(query.trim()));
  return typedWords.every((typed) => words.some((word) => word.startsWith(typed)));
}

/** Finds people by how any of their names start, in any order. */
export function findPeople<Person extends { readonly name: string }>(
  people: ReadonlyArray<Person>,
  query: string,
): ReadonlyArray<Person> {
  return people.filter(({ name }) => matchesWordStarts(name, query));
}
