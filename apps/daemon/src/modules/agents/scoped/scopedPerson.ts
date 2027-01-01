import type { DatabaseSync } from "node:sqlite";

import { DAY_MS, sqlAll, sqlGet } from "../../../store/queryRows.ts";
import { listMeetingGuests } from "../../calendar/store/meetingGuests.ts";
import { IS_SHOWN_SHARED_CHAT_SQL } from "../../chat/store/list/groupChat.ts";
import { DELETED_FLAG } from "../../chat/store/list/shownInChannel.ts";
import {
  type FoundPerson,
  findPeople,
  type PersonRecord,
} from "../../people/store/peopleToFind.ts";
import { readWholeAddress } from "../../search/searchNarrowing.ts";
import { foldText } from "../../search/searchText.ts";
import type { TimeRange } from "../../search/searchTimeWords.ts";
import { leaveOutCopies, listRepeatedChatIds, queryIncludedChatIds } from "./scopedChats.ts";
import { listScopedMeetingsWith } from "./ScopedEvents.ts";
import { formatLocalIso } from "./ScopedItem.ts";
import { excerpt } from "./scopedPages.ts";

const MAX_CHOICES = 20;
const MESSAGES_OF_A_CHAT = 5;
const RECENT_MS = 30 * DAY_MS;
const COVERS =
  "mail from their address, direct chats, what they wrote in channels and group chats in the last 30 days, and meetings from 30 days ago to 30 days ahead. Mail you sent them is in those conversations, or in search";
const COVERS_WITHOUT_ADDRESS =
  "direct chats, and what they wrote in channels and group chats in the last 30 days. Their address is not known, so mail and most meetings are left out: use search for those";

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
  | {
      readonly found: "several";
      readonly choices: ReadonlyArray<Described>;
      readonly hasMoreChoices: boolean;
    }
  | {
      readonly found: "one";
      readonly name: string;
      readonly email: string | undefined;
      /** What was looked at, as an empty list can also mean that something was not. */
      readonly covers: string;
      readonly mail: ReadonlyArray<Described>;
      readonly chats: ReadonlyArray<Described>;
      readonly inChannels: ReadonlyArray<Described>;
      readonly nextMeetings: ReadonlyArray<Described>;
      readonly lastMeetings: ReadonlyArray<Described>;
    };

function toRecentRange(nowMs: number): TimeRange {
  return { fromMs: nowMs - RECENT_MS, toMs: nowMs + RECENT_MS };
}

/** Finds when someone last wrote, going back a month for channels and group chats. */
function readLastHeardMs(db: DatabaseSync, { records }: FoundPerson): number {
  const inChats = records.map(({ chatId = "" }) =>
    sqlGet<{ readonly at: number | null }>(
      db,
      `SELECT max(created_at) AS at FROM items WHERE container_id = ? AND (flags_mask & 8) = 0`,
      chatId,
    ),
  );
  return Math.max(
    ...records.flatMap(({ lastMailMs, lastInSharedChatsMs }) => [lastMailMs, lastInSharedChatsMs]),
    ...inChats.map((row) => row?.at ?? 0),
  );
}

/** Describes someone a name can mean. `who` finds only them. */
function describeChoice(db: DatabaseSync, person: FoundPerson): Described {
  const lastHeardMs = readLastHeardMs(db, person);
  return {
    who: person.who,
    name: person.name,
    email: person.email,
    knownFrom: [...new Set(person.records.map(({ from }) => from))],
    lastHeardFrom: lastHeardMs === 0 ? undefined : formatLocalIso(lastHeardMs),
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
  accountIds: ReadonlyArray<string>,
  records: ReadonlyArray<PersonRecord>,
): ReadonlyArray<Described> {
  const leftOut = new Set(listRepeatedChatIds(db, accountIds));
  const chatIds = records.flatMap(({ chatId }) => chatId ?? []);
  const included = queryIncludedChatIds(db, accountIds, chatIds);
  return records
    .filter(({ chatId = "" }) => included.has(chatId) && !leftOut.has(chatId))
    .map(({ chatId = "", accountId, from }) => ({
      id: chatId,
      accountId,
      source: from,
      messages: sqlAll<ChatMessageRow>(db, NEWEST_IN_CHAT_SQL, chatId, MESSAGES_OF_A_CHAT),
    }))
    .toSorted((a, b) => (b.messages[0]?.created_at ?? 0) - (a.messages[0]?.created_at ?? 0))
    .map((chat) => ({ ...chat, messages: chat.messages.toReversed().map(describeMessage) }));
}

/** Reads what someone wrote in channels and group chats in the last month, newest first. */
function readSharedChatMessages(
  db: DatabaseSync,
  records: ReadonlyArray<PersonRecord>,
  { nowMs, limit }: PersonRequest,
): ReadonlyArray<Described> {
  const rows = records
    .filter(({ personKey }) => personKey !== "")
    .flatMap(({ accountId, personKey }) =>
      sqlAll<ChatMessageRow & { readonly chat_name: string }>(
        db,
        `SELECT i.id, i.container_id, i.sender_name, i.created_at, i.snippet, c.name AS chat_name
         FROM items i JOIN containers c ON c.id = i.container_id AND ${IS_SHOWN_SHARED_CHAT_SQL}
         WHERE i.account_id = ?1 AND i.created_at > ?2
           AND substr('/' || lower(i.sender_subject_id), -length(?3) - 1) = '/' || ?3
           AND (i.flags_mask & ${String(DELETED_FLAG)}) = 0
         ORDER BY i.created_at DESC LIMIT ?4`,
        accountId,
        nowMs - RECENT_MS,
        personKey,
        limit,
      ),
    )
    .toSorted((a, b) => b.created_at - a.created_at);
  return leaveOutCopies(db, rows, (row) => row.container_id)
    .slice(0, limit)
    .map((row) => ({ ...describeMessage(row), chatId: row.container_id, chat: row.chat_name }));
}

/** Reads the meetings with someone. Without an address, only those that give no address either. */
function readMeetingsWith(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  { name, email, nowMs }: Pick<FoundPerson, "name" | "email"> & Pick<PersonRequest, "nowMs">,
): { readonly next: ReadonlyArray<Described>; readonly last: ReadonlyArray<Described> } {
  const meetings = listScopedMeetingsWith(db, accountIds, {
    range: toRecentRange(nowMs),
    nowMs,
    isThem: (one) =>
      email === undefined
        ? one.email === "" && foldText(one.name) === foldText(name)
        : one.email.toLowerCase() === email.toLowerCase(),
  });
  const { next = [], last = [] } = Object.groupBy(meetings, ({ isOver }) =>
    isOver ? "last" : "next",
  );
  return {
    next: next.map(({ meeting }) => meeting),
    last: last.toSorted((a, b) => b.endMs - a.endMs).map(({ meeting }) => meeting),
  };
}

/**
 * Brings together what is recent with one person in the allowed accounts. Gives only what is surely
 * theirs, so by their address wherever that is known.
 */
export async function readScopedPerson(
  { db }: { readonly db: DatabaseSync },
  accountIds: ReadonlyArray<string>,
  request: PersonRequest & {
    readonly searchMailFrom: (address: string) => Promise<ReadonlyArray<Described>>;
  },
): Promise<PersonOutcome> {
  const { who, nowMs, limit, searchMailFrom } = request;
  const people = findPeople(db, accountIds, {
    who,
    guests: listMeetingGuests(db, accountIds, toRecentRange(nowMs)),
    inSharedChatsSinceMs: nowMs - RECENT_MS,
  });
  const [person, another] = people;
  if (another !== undefined) {
    const choices = people.slice(0, MAX_CHOICES).map((one) => describeChoice(db, one));
    return { found: "several", choices, hasMoreChoices: people.length > choices.length };
  }
  const { name, email, records } = person ?? {
    name: who,
    email: readWholeAddress(who),
    records: [],
  };
  if (person === undefined && email === undefined) return { found: "nobody" };
  const mail = email === undefined ? [] : await searchMailFrom(email);
  const { next, last } = readMeetingsWith(db, accountIds, { name, email, nowMs });
  const isKnown = person !== undefined || mail.length + next.length + last.length > 0;
  if (!isKnown) return { found: "nobody" };
  return {
    found: "one",
    name,
    email,
    covers: email === undefined ? COVERS_WITHOUT_ADDRESS : COVERS,
    mail,
    chats: readChatsWith(db, accountIds, records).slice(0, limit),
    inChannels: readSharedChatMessages(db, records, request),
    nextMeetings: next.slice(0, limit),
    lastMeetings: last.slice(0, limit),
  };
}
