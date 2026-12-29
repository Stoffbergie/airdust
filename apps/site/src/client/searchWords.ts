const IGNORED_WORDS = new Set(
  "from the a an last week about with on at in to of and my that this is".split(" "),
);

const SAME_WORDS: ReadonlyMap<string, string> = new Map([
  ["email", "mail"],
  ["emails", "mail"],
  ["meeting", "planning"],
  ["meetings", "planning"],
  ["bill", "invoice"],
  ["text", "whatsapp"],
]);

/** Drops capitals, accents and punctuation. */
export function simplify(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replaceAll(/[\u0300-\u036F?.,!’'-]/g, "");
}

export function wordsToFind(typed: string): ReadonlyArray<string> {
  return simplify(typed)
    .split(/\s+/)
    .filter((word) => word !== "" && !IGNORED_WORDS.has(word));
}

/** Tells whether two words are the same but for one wrong, missing or extra letter. */
function isNearlySame(first: string, second: string): boolean {
  if (Math.abs(first.length - second.length) > 1) {
    return false;
  }
  let at = 0;
  while (at < first.length && first[at] === second[at]) {
    at += 1;
  }
  const skipInFirst = first.length >= second.length ? 1 : 0;
  const skipInSecond = second.length >= first.length ? 1 : 0;
  return first.slice(at + skipInFirst) === second.slice(at + skipInSecond);
}

/** Tells whether simplified text holds a word, its singular or, when forgiving, a near miss. */
function holdsExactWord(text: string, word: string, isForgiving: boolean): boolean {
  const known = text.split(/\s+/);
  const isLong = word.length > 3;
  const singular = isLong && word.endsWith("s") ? word.slice(0, -1) : word;
  if (known.some((other) => other.startsWith(word) || other.startsWith(singular))) {
    return true;
  }
  return isForgiving && isLong && known.some((other) => isNearlySame(word, other));
}

/** Tells whether simplified text holds a word or another word for the same thing. */
export function holdsWord(text: string, word: string, isForgiving: boolean): boolean {
  const same = SAME_WORDS.get(word);
  return (
    holdsExactWord(text, word, isForgiving) ||
    (same !== undefined && holdsExactWord(text, same, isForgiving))
  );
}
