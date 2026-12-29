import { foldText, matchesEveryTerm } from "./searchText.ts";

const WORDS_BEFORE_MATCH = 5;
const WORDS_SHOWN = 30;

/** Tells which of the terms start at a word of a text. */
function listTermsAt(
  words: ReadonlyArray<string>,
  index: number,
  foldedTerms: ReadonlyArray<string>,
): ReadonlyArray<string> {
  return foldedTerms.filter((term) => {
    const compared = words.slice(index, index + term.split(" ").length).join(" ");
    return matchesEveryTerm(foldText(compared), [term]);
  });
}

/** Starts a text a few words before the first place that has the most of the terms together. */
export function startNearMatch(text: string, foldedTerms: ReadonlyArray<string>): string {
  const words = text.split(/\s+/);
  const matches = words.flatMap((_, index) =>
    listTermsAt(words, index, foldedTerms).map((term) => ({ index, term })),
  );
  let best = { index: 0, count: 0 };
  for (const [place, { index }] of matches.entries()) {
    const near = matches.slice(place).filter((match) => match.index < index + WORDS_SHOWN);
    const count = new Set(near.map(({ term }) => term)).size;
    if (count > best.count) best = { index, count };
  }
  const start = best.index - WORDS_BEFORE_MATCH;
  return start <= 0 ? text : `…${words.slice(start).join(" ")}`;
}
