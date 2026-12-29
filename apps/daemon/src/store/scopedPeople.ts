import type { DatabaseSync } from "node:sqlite";

import { findPeople } from "./peopleToFind.ts";
import { DAY_MS } from "./queryRows.ts";
import { listMeetingGuests } from "./ScopedEvents.ts";
import type { SearchedPeople } from "./searchConditions.ts";
import { readWholeAddress } from "./searchNarrowing.ts";

const KNOWN_FROM_MS = 90 * DAY_MS;

/** Whom to find, and as of when. */
export interface PeopleRequest {
  readonly who: string;
  readonly nowMs: number;
}

/** Finds everyone a name or address can mean, or nothing when that is nobody. */
export function findSearchedPeople(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  { who, nowMs }: PeopleRequest,
): SearchedPeople | undefined {
  const range = { fromMs: nowMs - KNOWN_FROM_MS, toMs: nowMs + KNOWN_FROM_MS };
  const people = findPeople(db, accountIds, {
    who,
    guests: listMeetingGuests(db, accountIds, range),
    inSharedChatsSinceMs: range.fromMs,
  });
  const address = readWholeAddress(who);
  if (people.length === 0 && address === undefined) return undefined;
  const records = people.flatMap((person) => person.records);
  const addresses = [address, ...people.map(({ email }) => email?.toLowerCase())];
  return {
    addresses: [...new Set(addresses.filter((one) => one !== undefined))],
    chatIds: records.flatMap(({ chatId }) => chatId ?? []),
    authors: records
      .filter(({ personKey }) => personKey !== "")
      .map(({ accountId, personKey }) => [accountId, personKey] as const),
  };
}
