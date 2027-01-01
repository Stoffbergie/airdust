import type { SearchAnswerView } from "@airdust/contracts";

import type { SearchReading } from "./searchReading.ts";

/**
 * What the name of a chat can have, when that is not just the words of the search. A writer, a
 * time, a kind or exact words ask for more than a name can tell, so then no name fits.
 */
export function readNameWords(reading: SearchReading): Pick<SearchAnswerView, "nameWords"> {
  const { who, words, isFromWho, when, kind } = reading;
  const terms = [...who, ...words];
  const isLimited = isFromWho || when !== undefined || kind !== undefined;
  if (isLimited || terms.some(({ isPhrase }) => isPhrase)) return { nameWords: "" };
  return who.length === 0 ? {} : { nameWords: terms.map(({ text }) => text).join(" ") };
}
