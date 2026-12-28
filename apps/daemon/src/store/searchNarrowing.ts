import type { DatabaseSync } from "node:sqlite";

import type { SearchNarrowing } from "./SearchItemQuery.ts";
import { senderTermsOf } from "./searchPeople.ts";
import { listPeopleInView } from "./searchRanking.ts";
import { readSearchShelf } from "./searchShelf.ts";
import { parseSearchTerms } from "./searchText.ts";
import type { TimeRange } from "./searchTimeWords.ts";

/** What a connection limits its search to, besides words. */
export interface SearchLimits {
  /** The name or address of who wrote it. */
  readonly from?: string | undefined;
  readonly range?: TimeRange | undefined;
}

export function isLimited(limits: SearchLimits | undefined): boolean {
  return limits?.from !== undefined || limits?.range !== undefined;
}

/** Looks up the other names and addresses that the allowed accounts know the person by. */
export function narrowSearch(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  { from = "", range }: SearchLimits,
): SearchNarrowing {
  const who = parseSearchTerms(from);
  const known =
    who.length === 0
      ? undefined
      : senderTermsOf(listPeopleInView(readSearchShelf(db), new Set(accountIds)), who);
  return {
    sender: known?.global ?? [],
    senderByAccount: known?.byAccount,
    ranges: range && [range],
    isTitleOnly: false,
  };
}
