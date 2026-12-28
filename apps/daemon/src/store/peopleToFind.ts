import type { DatabaseSync } from "node:sqlite";

import type { ChatSourceId } from "@airdust/contracts";

import { toPersonKey } from "./personPictures.ts";
import { sqlAll } from "./queryRows.ts";
import type { MeetingGuest } from "./ScopedEvents.ts";
import { readWholeAddress } from "./searchNarrowing.ts";
import { readSearchShelf } from "./searchShelf.ts";
import { foldText, matchesEverySearchTerm, parseSearchTerms } from "./searchText.ts";

/** What one place knows of someone: mail, a chat account, a calendar. */
export interface PersonRecord {
  readonly from: "mail" | ChatSourceId | "calendar";
  readonly accountId: string;
  readonly name: string;
  readonly email: string | undefined;
  /** How messages in this chat account say who wrote them, or empty. */
  readonly personKey: string;
  /** Their own chat, when there is one. */
  readonly chatId: string | undefined;
  /** When mail last came from them, or `0`. */
  readonly lastMailMs: number;
}

/** Someone in the allowed accounts, with everything that is surely about them. */
export interface FoundPerson {
  /** Finds only them. */
  readonly who: string;
  readonly name: string;
  readonly email: string | undefined;
  readonly records: ReadonlyArray<PersonRecord>;
}

/** Whom to find, and where to look for people who are only in meetings or channels. */
interface PersonQuestion {
  readonly who: string;
  readonly guests: ReadonlyArray<MeetingGuest>;
  readonly inChannelsSinceMs: number;
}

/** Reads who wrote since a moment in channels that are switched on. */
function readAuthorsInChannels(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  sinceMs: number,
): ReadonlySet<string> {
  const rows = sqlAll<{ readonly account_id: string; readonly sender_subject_id: string }>(
    db,
    `SELECT DISTINCT i.account_id, i.sender_subject_id FROM items i
     JOIN containers c ON c.id = i.container_id AND c.kind = 'channel' AND c.is_included = 1
     WHERE i.account_id IN (SELECT value FROM json_each(?)) AND i.created_at > ?`,
    JSON.stringify(accountIds),
    sinceMs,
  );
  return new Set(rows.map((row) => `${row.account_id} ${toPersonKey(row.sender_subject_id)}`));
}

/** Lists the people with mail or a chat, those who are only in channels, and those in meetings. */
function listRecords(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  { guests, inChannelsSinceMs }: PersonQuestion,
): ReadonlyArray<PersonRecord> {
  const known = readSearchShelf(db)
    .people.filter(({ accountId }) => accountIds.includes(accountId))
    .map(({ source, accountId, name, email, personKey, chatId, lastSeenMs }): PersonRecord => ({
      from: source,
      accountId,
      name,
      email,
      personKey,
      chatId,
      lastMailMs: source === "mail" ? lastSeenMs : 0,
    }));
  const hasChat = new Set(known.map(({ accountId, personKey }) => `${accountId} ${personKey}`));
  const authors = readAuthorsInChannels(db, accountIds, inChannelsSinceMs);
  const inChannels = sqlAll<{
    readonly account_id: string;
    readonly source: ChatSourceId;
    readonly person_key: string;
    readonly name: string;
    readonly email: string;
  }>(
    db,
    `SELECT p.account_id, a.source, p.person_key, p.name, p.email
     FROM chat_people p JOIN accounts a ON a.id = p.account_id
     WHERE p.is_self = 0 AND p.is_bot = 0 AND p.name != ''
       AND p.account_id IN (SELECT value FROM json_each(?))`,
    JSON.stringify(accountIds),
  )
    .filter((row) => {
      const key = `${row.account_id} ${row.person_key}`;
      return authors.has(key) && !hasChat.has(key);
    })
    .map((row): PersonRecord => ({
      from: row.source,
      accountId: row.account_id,
      name: row.name,
      email: row.email || undefined,
      personKey: row.person_key,
      chatId: undefined,
      lastMailMs: 0,
    }));
  const inMeetings = guests.map(({ name, email }): PersonRecord => ({
    from: "calendar",
    accountId: "",
    name: name || email,
    email: email || undefined,
    personKey: "",
    chatId: undefined,
    lastMailMs: 0,
  }));
  return [...known, ...inChannels, ...inMeetings];
}

/** Without an address, the same name in two places can be two people. */
function toIdentity({ from, accountId, name, email, personKey }: PersonRecord): string {
  if (email !== undefined) return email.toLowerCase();
  return from === "calendar" ? foldText(name) : `${accountId} ${personKey}`;
}

function describePerson([identity, records]: [string, ReadonlyArray<PersonRecord>]): FoundPerson {
  const [first] = records;
  const email = records.find((record) => record.email !== undefined)?.email;
  const chatId = records.find((record) => record.chatId !== undefined)?.chatId;
  return { who: email ?? chatId ?? identity, name: first?.name ?? identity, email, records };
}

/**
 * Finds the people a name, an address or a `who` from before can mean. Who has exactly this name
 * goes before those whose name only has these words in it.
 */
export function findPeople(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  question: PersonQuestion,
): ReadonlyArray<FoundPerson> {
  const { who } = question;
  const byIdentity = Map.groupBy(listRecords(db, accountIds, question), toIdentity);
  const people = [...byIdentity].map(describePerson);
  const exact = people.filter(
    (person) =>
      person.who.toLowerCase() === who.toLowerCase() || byIdentity.get(who) === person.records,
  );
  const terms = parseSearchTerms(who);
  if (exact.length > 0 || terms.length === 0 || readWholeAddress(who) !== undefined) return exact;
  const hasFullName = people.filter(({ records }) =>
    records.some(({ name }) => foldText(name) === foldText(who)),
  );
  if (hasFullName.length > 0) return hasFullName;
  return people.filter(({ records }) =>
    records.some(({ name }) => matchesEverySearchTerm(foldText(name), terms)),
  );
}
