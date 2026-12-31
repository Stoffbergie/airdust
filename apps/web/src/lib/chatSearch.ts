const ACCENTS = /[\u0300-\u036f]/g;

function foldText(text: string): string {
  return text.normalize("NFD").replace(ACCENTS, "").toLowerCase();
}

function splitWords(text: string): ReadonlyArray<string> {
  return foldText(text)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== "");
}

/** Whether every typed word starts a word of the text, in any order. */
export function matchesWordStarts(text: string, query: string): boolean {
  const words = splitWords(text);
  return splitWords(query).every((typed) => words.some((word) => word.startsWith(typed)));
}

/** Finds people by how any of their names start, in any order. */
export function findPeople<Person extends { readonly name: string }>(
  people: ReadonlyArray<Person>,
  query: string,
): ReadonlyArray<Person> {
  return people.filter(({ name }) => matchesWordStarts(name, query));
}
