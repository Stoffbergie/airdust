import type { DatabaseSync } from "node:sqlite";

import type { SearchHitView } from "@airdust/contracts";

import { sqlAll } from "../../store/queryRows.ts";
import { queryOwnMailAddresses } from "../mail/store/ownMail.ts";
import type { SearchedPeople, SearchNarrowing } from "./searchConditions.ts";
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
  /** The people it has to be from, to or with. */
  readonly people?: SearchedPeople | undefined;
  /** Whether it has to have a link. */
  readonly hasLink?: boolean | undefined;
  /** Whether it has to have a file. */
  readonly hasFile?: boolean | undefined;
  /** How the name of a file has to end. */
  readonly fileType?: string | undefined;
  /** The chats it has to be in. */
  readonly chatIds?: ReadonlyArray<string> | undefined;
  readonly kind?: SearchHitView["kind"] | undefined;
  /** Whether to give everything but events. */
  readonly leavesOutEvents?: boolean | undefined;
}

export function isLimited(limits: SearchLimits | undefined): boolean {
  const limit = limits?.from ?? limits?.range ?? limits?.people ?? limits?.chatIds;
  return limit !== undefined || limits?.hasLink === true || limits?.hasFile === true;
}

/** Whether this stands for the person Airdust belongs to, instead of naming someone. */
export function isMe(who: string): boolean {
  return /^(?:me|myself)$/i.test(who.trim());
}

/** The address that was given for a person, in small letters, or nothing when it was a name. */
export function readWholeAddress(from = ""): string | undefined {
  const address = from.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+$/.test(address) ? address : undefined;
}

function toFullNames(names: ReadonlyArray<ReadonlyArray<string>> = []): Array<string> {
  return names.filter((words) => words.length > 1).map((words) => words.join(" "));
}

/**
 * Finds the person an address belongs to, and those without an address who are surely the same:
 * they have the full name, and nobody else has it in the accounts of either. A name that others
 * have too is left out, so that it does not find them.
 */
function findPeopleWithAddress(
  people: ReadonlyArray<KnownPerson>,
  address: string,
): Array<KnownPerson> {
  const owner = people.find(({ email }) => email?.toLowerCase() === address);
  if (owner === undefined) return [];
  const isOnlyTheirs = (person: KnownPerson, name: string) =>
    [...person.namesByAccount.keys()].every(
      (accountId) =>
        people.filter(({ namesByAccount }) =>
          toFullNames(namesByAccount.get(accountId)).includes(name),
        ).length <= 1,
    );
  const names = toFullNames(owner.allNameWords).filter((name) => isOnlyTheirs(owner, name));
  const same = people.filter(
    (person) =>
      person.email === undefined &&
      toFullNames(person.allNameWords).some(
        (name) => names.includes(name) && isOnlyTheirs(person, name),
      ),
  );
  return [owner, ...same].map((person) => ({
    ...person,
    namesByAccount: new Map(
      [...person.namesByAccount].map(([accountId, known]) => [
        accountId,
        known.filter((words) => names.includes(words.join(" "))),
      ]),
    ),
  }));
}

/** The person's addresses in mail, and those they sign in to Teams with, which its events have. */
function readOwnAddresses(db: DatabaseSync): ReadonlySet<string> {
  const teams = sqlAll<{ readonly address: string }>(
    db,
    `SELECT address FROM accounts WHERE source = 'teams' AND enabled = 1 AND address LIKE '%@%'`,
  );
  return new Set([
    ...queryOwnMailAddresses(db),
    ...teams.map(({ address }) => address.toLowerCase()),
  ]);
}

/** Looks up the other names and addresses that the allowed accounts know the person by. */
export function narrowSearch(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  { from = "", range, people: withPeople, chatIds, hasLink, hasFile, fileType }: SearchLimits,
): SearchNarrowing {
  const contents = { hasLink, hasFile, fileType };
  const places = { people: withPeople, chatIds, ...contents, ranges: range && [range] };
  if (isMe(from)) {
    return { sender: [], mine: readOwnAddresses(db), ...places, isTitleOnly: false };
  }
  const who = parseSearchTerms(from);
  const people =
    who.length === 0 ? [] : listPeopleInView(readSearchShelf(db).people, new Set(accountIds));
  const address = readWholeAddress(from);
  const withAddress = address === undefined ? [] : findPeopleWithAddress(people, address);
  const known = who.length === 0 ? undefined : senderTermsOf(people, who, withAddress);
  return {
    sender: known?.global ?? [],
    senderByAccount: known?.byAccount,
    address,
    ...places,
    isTitleOnly: false,
  };
}
