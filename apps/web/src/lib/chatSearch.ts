const ACCENTS = /[\u0300-\u036f]/g;

function foldText(text: string): string {
  return text.normalize("NFD").replace(ACCENTS, "").toLowerCase();
}

/** Finds people by how any of their names start, in any order. */
export function findPeople<Person extends { readonly name: string }>(
  people: ReadonlyArray<Person>,
  query: string,
): ReadonlyArray<Person> {
  const words = foldText(query.trim())
    .split(/[\s-]+/)
    .filter((word) => word.length > 0);
  return people.filter((person) => {
    const names = foldText(person.name).split(/[\s-]+/);
    return words.every((word) => names.some((name) => name.startsWith(word)));
  });
}
