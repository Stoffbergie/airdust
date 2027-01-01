import type { DatabaseSync } from "node:sqlite";

import type { ChatSourceId } from "@airdust/contracts";

import { readKept } from "../../../store/keptReads.ts";
import { sqlAll } from "../../../store/queryRows.ts";
import type { MeetingGuest } from "../../agents/scoped/ScopedEvents.ts";
import { IS_SHOWN_SHARED_CHAT_SQL } from "../../chat/store/list/groupChat.ts";
import { DELETED_FLAG } from "../../chat/store/list/shownInChannel.ts";
import { readWholeAddress } from "../../search/searchNarrowing.ts";
import { readSearchShelf } from "../../search/searchShelf.ts";
import {
  foldText,
  matchesEverySearchTerm,
  parseSearchTerms,
  type SearchTerm,
} from "../../search/searchText.ts";
import type { KnownName } from "./closestNames.ts";
import { toPersonKey } from "./personPictures.ts";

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
  /** When they last wrote in a channel or group chat lately, or `0`. */
  readonly lastInSharedChatsMs: number;
}

/** Someone in the allowed accounts, with everything that is surely about them. */
export interface FoundPerson {
  /** Finds only them. */
  readonly who: string;
  readonly name: string;
  readonly email: string | undefined;
  readonly records: ReadonlyArray<PersonRecord>;
}

/** Whom to find, and where to look for people who are only in meetings or shared chats. */
interface PersonQuestion {
  readonly who: string;
  readonly guests: ReadonlyArray<MeetingGuest>;
  readonly inSharedChatsSinceMs: number;
}

/** Reads who wrote since a moment in channels and group chats that are switched on, and when last. */
function readAuthorsInSharedChats(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  sinceMs: number,
): ReadonlyMap<string, number> {
  const rows = sqlAll<{
    readonly account_id: string;
    readonly sender_subject_id: string;
    readonly last_ms: number;
  }>(
    db,
    `SELECT i.account_id, i.sender_subject_id, max(i.created_at) AS last_ms FROM items i
     JOIN containers c ON c.id = i.container_id AND ${IS_SHOWN_SHARED_CHAT_SQL}
     WHERE i.account_id IN (SELECT value FROM json_each(?)) AND i.created_at > ?
       AND (i.flags_mask & ${String(DELETED_FLAG)}) = 0
     GROUP BY i.account_id, i.sender_subject_id ORDER BY last_ms`,
    JSON.stringify(accountIds),
    sinceMs,
  );
  return new Map(
    rows.map((row) => [`${row.account_id} ${toPersonKey(row.sender_subject_id)}`, row.last_ms]),
  );
}

/** Someone as one place knows them, with their name ready to compare. */
interface ListedPerson {
  readonly record: PersonRecord;
  readonly identity: string;
  readonly foldedName: string;
  /** Whether they only count once they wrote in a shared chat. */
  readonly isOnlyInSharedChats: boolean;
}

function toListed(record: PersonRecord, isOnlyInSharedChats = false): ListedPerson {
  const { name } = record;
  return { record, identity: toIdentity(record), foldedName: foldText(name), isOnlyInSharedChats };
}

/** Reads everyone with mail or a chat in any account, and then those who are only in shared chats. */
function readEveryone(db: DatabaseSync): ReadonlyArray<ListedPerson> {
  const known = readSearchShelf(db).people.map(
    ({ source, accountId, name, email, personKey, chatId, lastSeenMs }): PersonRecord => ({
      from: source,
      accountId,
      name,
      email,
      personKey,
      chatId,
      lastMailMs: source === "mail" ? lastSeenMs : 0,
      lastInSharedChatsMs: 0,
    }),
  );
  const hasChat = new Set(known.map(({ accountId, personKey }) => `${accountId} ${personKey}`));
  const inSharedChats = sqlAll<{
    readonly account_id: string;
    readonly source: ChatSourceId;
    readonly person_key: string;
    readonly name: string;
    readonly email: string;
  }>(
    db,
    `SELECT p.account_id, a.source, p.person_key, p.name, p.email
     FROM chat_people p JOIN accounts a ON a.id = p.account_id
     WHERE p.is_self = 0 AND p.is_bot = 0 AND p.name != ''`,
  )
    .filter((row) => !hasChat.has(`${row.account_id} ${row.person_key}`))
    .map((row): PersonRecord => ({
      from: row.source,
      accountId: row.account_id,
      name: row.name,
      email: row.email || undefined,
      personKey: row.person_key,
      chatId: undefined,
      lastMailMs: 0,
      lastInSharedChatsMs: 0,
    }));
  return [
    ...known.map((record) => toListed(record)),
    ...inSharedChats.map((record) => toListed(record, true)),
  ];
}

function toGuestRecord({ name, email }: MeetingGuest): PersonRecord {
  return {
    from: "calendar",
    accountId: "",
    name: name || email,
    email: email || undefined,
    personKey: "",
    chatId: undefined,
    lastMailMs: 0,
    lastInSharedChatsMs: 0,
  };
}

/** Whether what one place knows of someone can make them the one that is asked about. */
function canBeMeant(
  { record, identity, foldedName }: ListedPerson,
  { who, terms }: { readonly who: string; readonly terms: ReadonlyArray<SearchTerm> },
): boolean {
  const asked = who.toLowerCase();
  const isNamed =
    identity === who || identity.toLowerCase() === asked || record.chatId?.toLowerCase() === asked;
  return isNamed || (terms.length > 0 && matchesEverySearchTerm(foldedName, terms));
}

function listEveryone(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  guests: ReadonlyArray<MeetingGuest>,
): ReadonlyArray<ListedPerson> {
  const everyone = readKept(db, "everyone", () => readEveryone(db));
  return [
    ...everyone.filter(({ record }) => accountIds.includes(record.accountId)),
    ...guests.map((guest) => toListed(toGuestRecord(guest))),
  ];
}

/** Lists the names of everyone in some accounts and meetings. */
export function listPeopleNames(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  guests: ReadonlyArray<MeetingGuest>,
): ReadonlyArray<KnownName> {
  return listEveryone(db, accountIds, guests).map(({ record, foldedName }) => ({
    name: record.name,
    foldedName,
  }));
}

/**
 * Lists what is known of everyone the question can be about: who has mail or a chat, who is only in
 * shared chats, and who is in meetings. Who wrote in shared chats takes long to read, so that is
 * only done for the accounts these people are in.
 */
function listRecords(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  { who, guests, inSharedChatsSinceMs }: PersonQuestion,
): ReadonlyArray<PersonRecord> {
  const listed = listEveryone(db, accountIds, guests);
  const asked = { who, terms: parseSearchTerms(who) };
  const meant = new Set(
    listed.filter((one) => canBeMeant(one, asked)).map(({ identity }) => identity),
  );
  const found = listed.filter(({ identity }) => meant.has(identity));
  const chatPeople = found.filter(({ record }) => record.personKey !== "");
  const chatAccountIds = new Set(chatPeople.map(({ record }) => record.accountId));
  if (chatAccountIds.size === 0) return found.map(({ record }) => record);
  const authors = readAuthorsInSharedChats(db, [...chatAccountIds], inSharedChatsSinceMs);
  return found.flatMap(({ record, isOnlyInSharedChats }) => {
    const lastMs = authors.get(`${record.accountId} ${record.personKey}`);
    if (isOnlyInSharedChats && lastMs === undefined) return [];
    return [{ ...record, lastInSharedChatsMs: lastMs ?? 0 }];
  });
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
