import type { DatabaseSync } from "node:sqlite";

import { DAY_MS } from "../../../store/queryRows.ts";
import { listMeetingGuests } from "../../calendar/store/meetingGuests.ts";
import type { KnownName } from "../../people/store/closestNames.ts";
import { findPeople, listPeopleNames } from "../../people/store/peopleToFind.ts";
import type { SearchedPeople } from "../../search/searchConditions.ts";
import { readWholeAddress } from "../../search/searchNarrowing.ts";
import type { TimeRange } from "../../search/searchTimeWords.ts";

const KNOWN_FROM_MS = 90 * DAY_MS;

/** Whom to find, and as of when. */
export interface PeopleRequest {
  readonly who: string;
  readonly nowMs: number;
  /** The accounts to know them from, unless they are in none of these. */
  readonly onlyIn?: ReadonlyArray<string> | undefined;
  /** The time that is asked about, as they can have written only then. */
  readonly range?: TimeRange | undefined;
}

/** Since when to know people: from the time that is asked about, or some time before its end. */
function findKnownFromMs({ nowMs, range }: PeopleRequest): number {
  const lately = nowMs - KNOWN_FROM_MS;
  if (range === undefined) return lately;
  return Math.min(lately, range.fromMs > 0 ? range.fromMs : range.toMs - KNOWN_FROM_MS);
}

function findPeopleIn(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  request: PeopleRequest,
): SearchedPeople {
  const { who, nowMs } = request;
  const range = { fromMs: findKnownFromMs(request), toMs: nowMs + KNOWN_FROM_MS };
  const people = findPeople(db, accountIds, {
    who,
    guests: listMeetingGuests(db, accountIds, range),
    inSharedChatsSinceMs: range.fromMs,
  });
  const address = readWholeAddress(who);
  const records = people.flatMap((person) => person.records);
  const addresses = [address, ...people.map(({ email }) => email?.toLowerCase())];
  return {
    name: address === undefined ? who : "",
    names: people.map((person) => person.name.toLowerCase()),
    addresses: [...new Set(addresses.filter((one) => one !== undefined))],
    chatIds: records.flatMap(({ chatId }) => chatId ?? []),
    authors: records
      .filter(({ personKey }) => personKey !== "")
      .map(({ accountId, personKey }) => [accountId, personKey] as const),
  };
}

/**
 * Finds everyone a name or address can mean, first in the accounts that are asked about. When
 * nobody has a name lately, someone who had it once is meant.
 */
function findSearchedPeople(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  request: PeopleRequest,
): SearchedPeople {
  const { onlyIn, range } = request;
  if (onlyIn !== undefined) {
    const asked = accountIds.filter((id) => onlyIn.includes(id));
    const inAsked = findPeopleIn(db, asked, request);
    if (inAsked.names.length > 0) return inAsked;
  }
  const people = findPeopleIn(db, accountIds, request);
  const isKnown = people.names.length + people.addresses.length > 0;
  if (isKnown || range !== undefined) return people;
  return findPeopleIn(db, accountIds, { ...request, range: { fromMs: 1, toMs: request.nowMs } });
}

function listKnownPeople(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  { nowMs, onlyIn = accountIds }: Pick<PeopleRequest, "nowMs" | "onlyIn">,
): ReadonlyArray<KnownName> {
  const range = { fromMs: nowMs - KNOWN_FROM_MS, toMs: nowMs + KNOWN_FROM_MS };
  const asked = accountIds.filter((id) => onlyIn.includes(id));
  return listPeopleNames(db, asked, listMeetingGuests(db, asked, range));
}

/** Whom a search can be about, in the accounts a connection may read. */
export interface ScopedPeople {
  /** Finds whom a search can be about. */
  findPeople(request: PeopleRequest): SearchedPeople;
  /** Lists the names of everyone a search can be about, in all accounts or only in some. */
  listPeople(request: Pick<PeopleRequest, "nowMs" | "onlyIn">): ReadonlyArray<KnownName>;
}

export function openScopedPeople(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
): ScopedPeople {
  return {
    findPeople: (request) => findSearchedPeople(db, accountIds, request),
    listPeople: (request) => listKnownPeople(db, accountIds, request),
  };
}
