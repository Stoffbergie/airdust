import type { DatabaseSync } from "node:sqlite";

import type { AvatarTint, ChatSourceId } from "@airdust/contracts";
import { isUnreadAddress } from "@airdust/shared/mail/automaticMail";
import { buildSenderVisual } from "@airdust/shared/people/senderVisual";

import { readKept } from "../../../store/keptReads.ts";
import { isSenderIndexMade } from "../../../store/laterIndexes.ts";
import { sqlAll } from "../../../store/queryRows.ts";
import { CHAT_SOURCES_SQL } from "../../chat/store/chatSourcesSql.ts";
import { IS_SHOWN_SHARED_CHAT_SQL } from "../../chat/store/list/groupChat.ts";
import { normalizeEmail } from "../../chat/store/list/newChatSenders.ts";
import { DELETED_FLAG } from "../../chat/store/list/shownInChannel.ts";
import { isUnnamedChat } from "../../chat/store/list/unnamedChat.ts";
import { FROM_APP_FLAG, readAuthorId } from "../../chat/store/messages/chatAuthorId.ts";
import {
  CAN_START_CHATS_SQL,
  resolveTeamsDmPersonKey,
} from "../../chat/store/people/newChatPeople.ts";
import {
  HONORIFIC_TITLE,
  type KnownPerson,
  stripHonorificWords,
} from "../../search/searchPeople.ts";
import { foldText } from "../../search/searchText.ts";
import { toPersonKey } from "./personPictures.ts";

const OWN_FLAG = 8;
const RECENT_MAILS_PER_ACCOUNT = 500;
const ANNOUNCING_ADDRESS =
  /^(notifications?|mailer-daemon|postmaster|bounces?|newsletters?|alerts?)\b/i;
const CHAT_ID = /^\d+:/;

function isAutomated(address: string): boolean {
  return isUnreadAddress(address) || ANNOUNCING_ADDRESS.test(address);
}

interface PersonRow {
  readonly account_id: string;
  readonly source: "mail" | ChatSourceId;
  readonly subject_id: string;
  readonly value_norm: string;
  readonly display_name: string;
  readonly initials: string;
  readonly tint: string;
  readonly chat_id: string | null;
  readonly chat_at: number | null;
}

/** Everyone in the mail accounts, and everyone with a chat of their own. A group is nobody. */
const PEOPLE_SQL = `
  SELECT e.account_id, e.source, e.subject_id, e.value_norm, e.display_name, e.initials, e.tint,
         c.id AS chat_id,
         (SELECT max(i.created_at) FROM items i WHERE i.container_id = c.id) AS chat_at
  FROM identity_endpoints e
  LEFT JOIN containers c ON c.id = e.dm_id AND c.is_included = 1
  WHERE e.is_self = 0 AND (e.source = 'mail' OR (c.id IS NOT NULL
    AND (e.value_norm != c.external_id OR c.external_id LIKE '%@unq.gbl.spaces')))`;

interface ChatPersonRow {
  readonly account_id: string;
  readonly person_key: string;
  readonly name: string;
  readonly email: string;
  readonly is_self: number;
  readonly is_bot: number;
}

/** Reads what Teams and Slack tell about the people in chats. */
function readChatPeople(db: DatabaseSync): ReadonlyMap<string, ChatPersonRow> {
  const rows = sqlAll<ChatPersonRow>(
    db,
    `SELECT account_id, person_key, name, email, is_self, is_bot FROM chat_people`,
  );
  return new Map(rows.map((row) => [`${row.account_id} ${row.person_key}`, row]));
}

function readPersonKey(row: PersonRow): string {
  return row.source === "mail" ? "" : toPersonKey(row.value_norm);
}

function readAddress(row: PersonRow, chatPerson: ChatPersonRow | undefined): string | undefined {
  if (chatPerson !== undefined && chatPerson.email !== "") return chatPerson.email;
  const isAddress = row.value_norm.includes("@") && !CHAT_ID.test(row.value_norm);
  return isAddress ? row.value_norm : undefined;
}

function readLastMailMoments(db: DatabaseSync): ReadonlyMap<string, number> {
  const moments = new Map<string, number>();
  const mailAccounts = sqlAll<{ readonly id: string }>(
    db,
    `SELECT id FROM accounts WHERE source = 'mail' AND enabled = 1`,
  );
  for (const { id } of mailAccounts) {
    const newest = sqlAll<{ readonly email: string; readonly created_at: number }>(
      db,
      `SELECT lower(sender_email) AS email, created_at FROM items
       WHERE account_id = ? AND source = 'mail' AND sender_email <> ''
       ORDER BY created_at DESC LIMIT ?`,
      id,
      RECENT_MAILS_PER_ACCOUNT,
    );
    for (const { email, created_at } of newest) {
      const key = `${id} ${email}`;
      if (!moments.has(key)) moments.set(key, created_at);
    }
  }
  return moments;
}

function readFirstName(displayName: string): string {
  const rawParts = displayName.trim().split(/\s+/);
  const first = rawParts[0] ?? displayName;
  const second = rawParts[1];
  const picked = second !== undefined && HONORIFIC_TITLE.test(foldText(first)) ? second : first;
  return picked.replace(/[^\p{L}\p{N}]+$/u, "");
}

function isPersonName(name: string): boolean {
  return !name.includes("@") && !isUnnamedChat(name) && /\p{L}/u.test(name);
}

/** Orders mail people alike in every other way. Chat people stay in the order they are stored in. */
function readMailSubject(person: KnownPerson): string {
  return person.source === "mail" ? person.subjectId : "";
}

/** The names someone is found by. */
function describeNames(accountId: string, name: string) {
  const rawWords = foldText(name).split(" ");
  const nameWords = stripHonorificWords(rawWords);
  const allNameWords = nameWords.length < rawWords.length ? [nameWords, rawWords] : [rawWords];
  return {
    name,
    firstName: readFirstName(name),
    nameWords,
    allNameWords,
    commaNameWords: name.includes(",") ? allNameWords : [],
    namesByAccount: new Map([[accountId, allNameWords]]),
  };
}

interface WriterRow {
  readonly account_id: string;
  readonly person: string;
  readonly name: string;
  readonly last_ms: number;
}

/** Picks what a person said under their name, and not what an app wrote or what was deleted. */
const HAS_NAMED_WRITER_SQL = `(flags_mask & ${String(OWN_FLAG | FROM_APP_FLAG | DELETED_FLAG)}) = 0
  AND sender_name != '' AND lower(sender_name) != 'unknown person'`;

/**
 * Everyone who wrote in a channel or group chat, and when last. Goes from one writer in the index
 * to the next, as reading every message for this takes several times as long.
 */
const WRITERS_SQL = `
  WITH RECURSIVE writers(account_id, chat_id, person) AS (
    SELECT c.account_id, c.id,
           (SELECT min(sender_subject_id) FROM items
            WHERE container_id = c.id AND sender_subject_id > '')
    FROM containers c WHERE c.source IN (${CHAT_SOURCES_SQL}) AND ${IS_SHOWN_SHARED_CHAT_SQL}
    UNION ALL
    SELECT account_id, chat_id,
           (SELECT min(sender_subject_id) FROM items
            WHERE container_id = chat_id AND sender_subject_id > person)
    FROM writers WHERE person IS NOT NULL
  )
  SELECT writers.account_id, person, sender_name AS name, max(created_at) AS last_ms
  FROM writers JOIN items ON items.rowid = (
    SELECT rowid FROM items
    WHERE container_id = chat_id AND sender_subject_id = person AND ${HAS_NAMED_WRITER_SQL}
    ORDER BY created_at DESC LIMIT 1)
  GROUP BY writers.account_id, person ORDER BY last_ms`;

/** Reads when each person last wrote in a shared chat, for which the store gets an index later. */
function readWriters(db: DatabaseSync): ReadonlyMap<string, WriterRow> {
  return new Map(
    sqlAll<WriterRow>(db, WRITERS_SQL).flatMap((row) => {
      const { account_id, person } = row;
      const personKey = readAuthorId({
        account_id,
        sender_subject_id: person,
        is_self: 0,
        flags_mask: 0,
      });
      return personKey === undefined ? [] : [[`${account_id} ${personKey}`, row] as const];
    }),
  );
}

/** Reads the chat accounts in which a new chat can be started. */
function readOpenAccounts(db: DatabaseSync): ReadonlyMap<string, ChatSourceId> {
  const rows = sqlAll<{ readonly id: string; readonly source: ChatSourceId }>(
    db,
    `SELECT id, source FROM accounts
     WHERE source IN (${CHAT_SOURCES_SQL}) AND enabled = 1 AND ${CAN_START_CHATS_SQL}`,
  );
  return new Map(rows.map(({ id, source }) => [id, source]));
}

/** Lists the people chat accounts know who have no chat of their own yet. */
function readPeopleWithoutChat(
  db: DatabaseSync,
  {
    people,
    writers,
  }: {
    readonly people: ReadonlyArray<KnownPerson>;
    readonly writers: ReadonlyMap<string, WriterRow>;
  },
): Array<KnownPerson> {
  const chatPeople = readChatPeople(db);
  const openAccounts = readOpenAccounts(db);
  const ownPeople = [...chatPeople.values()].filter(({ is_self }) => is_self === 1);
  const readOwnKeys = (accountId: string) =>
    new Set(
      ownPeople
        .filter(({ account_id }) => account_id === accountId)
        .map(({ person_key }) => person_key),
    );
  const knownKeys = new Set(
    people.map((person) => {
      const { accountId, chatId: dmId, personKey } = person;
      const isOldTeamsChat = dmId !== undefined && personKey.startsWith("19:");
      if (!isOldTeamsChat) return `${accountId} ${personKey}`;
      const excludedKeys = readOwnKeys(accountId);
      const resolved = resolveTeamsDmPersonKey({ db, dmId, excludedKeys });
      return `${accountId} ${resolved ?? personKey}`;
    }),
  );
  const isNew = (key: string) => {
    const listed = chatPeople.get(key);
    return listed?.is_self !== 1 && listed?.is_bot !== 1 && !knownKeys.has(key);
  };
  const newKeys = new Set([...chatPeople.keys(), ...writers.keys()].filter(isNew));
  return [...newKeys].flatMap((key) => {
    const listed = chatPeople.get(key);
    const writer = writers.get(key);
    const accountId = listed?.account_id ?? writer?.account_id ?? "";
    const source = openAccounts.get(accountId);
    const name = listed?.name || writer?.name || "";
    const hasName = isPersonName(name) && name.toLowerCase() !== "unknown person";
    if (source === undefined || !hasName) return [];
    const personKey = listed?.person_key ?? toPersonKey(writer?.person ?? "");
    return [
      {
        accountId,
        source,
        ...describeNames(accountId, name),
        ...buildSenderVisual(name),
        email: normalizeEmail(listed?.email),
        chatId: undefined,
        subjectId: personKey,
        personKey,
        lastSeenMs: 0,
        lastInSharedChatsMs: writer?.last_ms ?? 0,
      },
    ];
  });
}

/** Lists everyone with mail or a chat of their own, read again only after a change. */
export function readKeptPeople(db: DatabaseSync): ReadonlyArray<KnownPerson> {
  return readKept(db, "people", () => readKnownPeople(db));
}

/** Lists the people on the shelf and those there is no chat with yet. */
export function readPeopleAndStrangers(db: DatabaseSync): ReadonlyArray<KnownPerson> {
  const hasWriters = isSenderIndexMade(db);
  return readKept(db, hasWriters ? "peopleAndWriters" : "peopleWithoutWriters", () => {
    const people = readKeptPeople(db);
    const writers = hasWriters ? readWriters(db) : new Map<string, WriterRow>();
    return [...people, ...readPeopleWithoutChat(db, { people, writers })];
  });
}

/** Lists everyone with mail or a chat of their own, the one heard from last first. */
function readKnownPeople(db: DatabaseSync): Array<KnownPerson> {
  const chatPeople = readChatPeople(db);
  const lastMails = readLastMailMoments(db);
  return sqlAll<PersonRow>(db, PEOPLE_SQL)
    .flatMap((row) => {
      const personKey = readPersonKey(row);
      const chatPerson = chatPeople.get(`${row.account_id} ${personKey}`);
      const email = readAddress(row, chatPerson);
      const isPerson = isPersonName(row.display_name) && !isAutomated(email ?? "");
      if (!isPerson || chatPerson?.is_bot === 1) return [];
      const lastMailMs =
        row.source === "mail" && email !== undefined
          ? (lastMails.get(`${row.account_id} ${email.toLowerCase()}`) ?? 0)
          : 0;
      return [
        {
          accountId: row.account_id,
          source: row.source,
          ...describeNames(row.account_id, row.display_name),
          email,
          chatId: row.chat_id ?? undefined,
          subjectId: row.subject_id,
          personKey,
          initials: row.initials,
          tint: row.tint as AvatarTint,
          lastSeenMs: Math.max(row.chat_at ?? 0, lastMailMs),
          lastInSharedChatsMs: 0,
        },
      ];
    })
    .sort(
      (a, b) =>
        b.lastSeenMs - a.lastSeenMs ||
        a.name.localeCompare(b.name) ||
        readMailSubject(a).localeCompare(readMailSubject(b)),
    );
}
