import type { DatabaseSync } from "node:sqlite";

import { DAY_MS, sqlAll } from "./queryRows.ts";
import { listRepeatedChatIds, queryIncludedChatIds } from "./scopedChats.ts";
import { listScopedMeetingsWith } from "./ScopedEvents.ts";
import { formatLocalIso } from "./ScopedItem.ts";
import { excerpt } from "./scopedPages.ts";
import { findPeopleNamed, type KnownPerson } from "./searchPeople.ts";
import { listPeopleInView } from "./searchRanking.ts";
import { readSearchShelf } from "./searchShelf.ts";
import { foldText, matchesEverySearchTerm, parseSearchTerms } from "./searchText.ts";
import { DELETED_FLAG } from "./shownInChannel.ts";

const MAX_CHOICES = 20;
const MESSAGES_OF_A_CHAT = 5;
const RECENT_MS = 30 * DAY_MS;

type Described = Record<string, unknown>;

/** Whom a connection asks about, and how much it wants of everything. */
export interface PersonRequest {
  /** A name, an address, or what a choice gave in `who`. */
  readonly who: string;
  readonly nowMs: number;
  readonly limit: number;
}

/** What is recent with one person, or the people the name can mean. */
export type PersonOutcome =
  | { readonly found: "nobody" }
  | { readonly found: "several"; readonly choices: ReadonlyArray<Described> }
  | {
      readonly found: "one";
      readonly name: string;
      readonly email: string | undefined;
      readonly mail: ReadonlyArray<Described>;
      readonly chats: ReadonlyArray<Described>;
      readonly inChannels: ReadonlyArray<Described>;
      readonly nextMeetings: ReadonlyArray<Described>;
      readonly lastMeetings: ReadonlyArray<Described>;
    };

/** Finds the people a name, an address or the id of a chat with them can mean. */
function findPeople(people: ReadonlyArray<KnownPerson>, who: string): ReadonlyArray<KnownPerson> {
  const exact = people.filter(
    ({ email, chatId }) => email?.toLowerCase() === who.toLowerCase() || chatId === who,
  );
  if (exact.length > 0) return exact;
  const terms = parseSearchTerms(who);
  if (terms.length === 0) return [];
  const named = findPeopleNamed(people, terms);
  if (named.length > 0) return named;
  return people.filter(({ allNameWords }) =>
    allNameWords.some((words) => matchesEverySearchTerm(words.join(" "), terms)),
  );
}

/** Describes someone a name can mean. `who` finds only them. */
function describeChoice(person: KnownPerson): Described {
  return {
    who: person.email ?? person.chatId,
    name: person.name,
    email: person.email,
    source: person.source,
    lastHeardFrom: person.lastSeenMs === 0 ? undefined : formatLocalIso(person.lastSeenMs),
  };
}

interface ChatMessageRow {
  readonly id: string;
  readonly container_id: string;
  readonly sender_name: string;
  readonly created_at: number;
  readonly snippet: string;
}

function describeMessage(message: ChatMessageRow): Described {
  return {
    id: message.id,
    from: message.sender_name,
    at: formatLocalIso(message.created_at),
    text: excerpt(message.snippet),
  };
}

const NEWEST_IN_CHAT_SQL = `SELECT id, container_id, sender_name, created_at, snippet FROM items
  WHERE container_id = ? AND (flags_mask & ${String(DELETED_FLAG)}) = 0
  ORDER BY created_at DESC LIMIT ?`;

/** Reads the direct chats with someone, the one used last first. */
function readChatsWith(
  db: DatabaseSync,
  records: ReadonlyArray<KnownPerson>,
  leftOut: ReadonlySet<string>,
): ReadonlyArray<Described> {
  return records
    .filter(({ chatId }) => chatId !== undefined && !leftOut.has(chatId))
    .toSorted((a, b) => b.lastSeenMs - a.lastSeenMs)
    .map(({ chatId = "", accountId, source }) => ({
      id: chatId,
      accountId,
      source,
      messages: sqlAll<ChatMessageRow>(db, NEWEST_IN_CHAT_SQL, chatId, MESSAGES_OF_A_CHAT)
        .reverse()
        .map(describeMessage),
    }));
}

/** Reads what someone wrote in channels in the last month, newest first. */
function readChannelMessages(
  db: DatabaseSync,
  records: ReadonlyArray<KnownPerson>,
  { leftOut, nowMs, limit }: PersonRequest & { readonly leftOut: ReadonlySet<string> },
): ReadonlyArray<Described> {
  const rows = records
    .filter(({ source }) => source !== "mail")
    .flatMap(({ accountId, subjectId }) =>
      sqlAll<ChatMessageRow & { readonly chat_name: string }>(
        db,
        `SELECT i.id, i.container_id, i.sender_name, i.created_at, i.snippet, c.name AS chat_name
         FROM items i JOIN containers c ON c.id = i.container_id AND c.kind = 'channel'
         WHERE i.account_id = ?1 AND i.created_at > ?2
           AND substr(lower(i.sender_subject_id), -length(?3)) = lower(?3)
           AND (i.flags_mask & ${String(DELETED_FLAG)}) = 0
         ORDER BY i.created_at DESC LIMIT ?4`,
        accountId,
        nowMs - RECENT_MS,
        subjectId,
        limit,
      ),
    );
  const channelIds = rows.map((row) => row.container_id);
  const accountIds = records.map(({ accountId }) => accountId);
  const included = queryIncludedChatIds(db, accountIds, channelIds);
  return rows
    .filter(({ container_id }) => included.has(container_id) && !leftOut.has(container_id))
    .sort((a, b) => b.created_at - a.created_at)
    .slice(0, limit)
    .map((row) => ({ ...describeMessage(row), chatId: row.container_id, chat: row.chat_name }));
}

/** Whether two records of accounts are of one person. */
function isSamePerson(a: KnownPerson, b: KnownPerson): boolean {
  if (a.accountId === b.accountId && a.subjectId === b.subjectId) return true;
  return a.email !== undefined && a.email.toLowerCase() === b.email?.toLowerCase();
}

/**
 * Brings together what is recent with one person in the allowed accounts. An address nobody is
 * known by is looked up all the same, because Apple Mail can have older mail with it.
 */
export async function readScopedPerson(
  { db }: { readonly db: DatabaseSync },
  accountIds: ReadonlyArray<string>,
  request: PersonRequest & {
    readonly searchMail: (words: string) => Promise<ReadonlyArray<Described>>;
  },
): Promise<PersonOutcome> {
  const { who, nowMs, limit, searchMail } = request;
  const shelf = readSearchShelf(db);
  const people = findPeople(listPeopleInView(shelf, new Set(accountIds)), who);
  const [person, another] = people;
  if (another !== undefined) {
    return { found: "several", choices: people.slice(0, MAX_CHOICES).map(describeChoice) };
  }
  const email = person?.email ?? (/^\S+@\S+$/.test(who) ? who : undefined);
  const mail = email === undefined ? [] : await searchMail(`"${email.replaceAll('"', "")}"`);
  const name = person?.name ?? who;
  const records =
    person === undefined
      ? []
      : shelf.people.filter(
          (record) => accountIds.includes(record.accountId) && isSamePerson(record, person),
        );
  const isThem = (one: {
    readonly name?: string | undefined;
    readonly email?: string | undefined;
  }) =>
    email === undefined
      ? foldText(one.name ?? "") === foldText(name)
      : one.email?.toLowerCase() === email.toLowerCase();
  const meetings = listScopedMeetingsWith(db, accountIds, {
    range: { fromMs: nowMs - RECENT_MS, toMs: nowMs + RECENT_MS },
    isThem,
  });
  if (person === undefined && mail.length === 0 && meetings.length === 0)
    return { found: "nobody" };
  const leftOut = new Set(listRepeatedChatIds(db, accountIds));
  const next = meetings.filter(({ endMs }) => endMs > nowMs);
  const last = meetings.filter(({ endMs }) => endMs <= nowMs).toReversed();
  return {
    found: "one",
    name,
    email,
    mail,
    chats: readChatsWith(db, records, leftOut),
    inChannels: readChannelMessages(db, records, { ...request, leftOut }),
    nextMeetings: next.slice(0, limit).map(({ meeting }) => meeting),
    lastMeetings: last.slice(0, limit).map(({ meeting }) => meeting),
  };
}
