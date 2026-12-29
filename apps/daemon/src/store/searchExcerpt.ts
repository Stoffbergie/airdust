import { foldText, matchesEveryTerm } from "./searchText.ts";

const WORDS_BEFORE_MATCH = 5;
const CHARS_BEFORE_MATCH = 50;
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

/** Goes back a few words from a match, but not so far that long ones push it out of view. */
function findStart(words: ReadonlyArray<string>, matchIndex: number): number {
  const earliest = Math.max(0, matchIndex - WORDS_BEFORE_MATCH);
  let start = matchIndex;
  let shown = 0;
  while (start > earliest) {
    shown += (words[start - 1] ?? "").length + 1;
    if (shown > CHARS_BEFORE_MATCH) break;
    start -= 1;
  }
  return start;
}

/** Starts a text a few words before the first place that has the most of the terms together. */
export function startNearMatch(text: string, foldedTerms: ReadonlyArray<string>): string {
  const words = text.split(/\s+/);
  const matches = words.flatMap((_, index) =>
    listTermsAt(words, index, foldedTerms).map((term) => ({ index, term })),
  );
  let best = { index: 0, count: 0 };
  for (const [place, { index }] of matches.entries()) {
    const near = new Set<string>();
    for (let next = place; next < matches.length; next += 1) {
      const match = matches[next];
      if (match === undefined || match.index >= index + WORDS_SHOWN) break;
      near.add(match.term);
    }
    if (near.size > best.count) best = { index, count: near.size };
    if (best.count === foldedTerms.length) break;
  }
  const start = findStart(words, best.index);
  return start === 0 ? text : `…${words.slice(start).join(" ")}`;
}
