import type { DatabaseSync } from "node:sqlite";

import type { SearchHitView } from "@airdust/contracts";

import type { SearchNarrowing } from "./SearchItemQuery.ts";
import { type KnownPerson, senderTermsOf } from "./searchPeople.ts";
import { listPeopleInView } from "./searchRanking.ts";
import { readSearchShelf } from "./searchShelf.ts";
import { parseSearchTerms } from "./searchText.ts";
import type { TimeRange } from "./searchTimeWords.ts";

/** What a connection limits its search to, besides words. */
export interface SearchLimits {
  /** The name or address of who wrote it. */
  readonly from?: string | undefined;
  readonly range?: TimeRange | undefined;
  readonly kind?: SearchHitView["kind"] | undefined;
}

export function isLimited(limits: SearchLimits | undefined): boolean {
  return limits?.from !== undefined || limits?.range !== undefined;
}

/**
 * Finds the people an address belongs to: whoever has it, and whoever has their full name. A first
 * name alone can be anybody's.
 */
function findPeopleWithAddress(
  people: ReadonlyArray<KnownPerson>,
  address: string,
): Array<KnownPerson> {
  const fullNames = people
    .filter(({ email }) => email?.toLowerCase() === address.trim().toLowerCase())
    .flatMap(({ allNameWords }) => allNameWords)
    .filter((words) => words.length > 1)
    .map((words) => words.join(" "));
  return people.filter(({ allNameWords }) =>
    allNameWords.some((words) => fullNames.includes(words.join(" "))),
  );
}

/** Looks up the other names and addresses that the allowed accounts know the person by. */
export function narrowSearch(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  { from = "", range }: SearchLimits,
): SearchNarrowing {
  const who = parseSearchTerms(from);
  const people = who.length === 0 ? [] : listPeopleInView(readSearchShelf(db), new Set(accountIds));
  const known =
    who.length === 0 ? undefined : senderTermsOf(people, who, findPeopleWithAddress(people, from));
  return {
    sender: known?.global ?? [],
    senderByAccount: known?.byAccount,
    ranges: range && [range],
    isTitleOnly: false,
  };
}
