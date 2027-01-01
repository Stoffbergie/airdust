import type { DatabaseSync } from "node:sqlite";

import { DAY_MS, sqlAll, sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { findChatOf } from "../../chat/store/list/chatToAnswer.ts";
import { isChatWithSelf } from "../../chat/store/list/chatWithSelf.ts";
import { IS_SHOWN_SHARED_CHAT_SQL } from "../../chat/store/list/groupChat.ts";
import { DELETED_FLAG, SELF_FLAG } from "../../chat/store/list/shownInChannel.ts";
import { type BodyRow, readOwnWords } from "../../chat/store/messages/chatMessageBody.ts";
import { queryOwnMailAddresses } from "../../mail/store/ownMail.ts";
import { isLikelyPersonalMailAddress } from "../../mail/store/personalMailAddress.ts";
import { toPersonKey } from "../../people/store/personPictures.ts";
import { IS_NOT_UNSENT_SQL } from "../../search/searchConditions.ts";
import { readSearchShelf } from "../../search/searchShelf.ts";
import { foldText } from "../../search/searchText.ts";
import { findMailReceiver } from "../store/drafts/AgentReplyDraft.ts";
import type { ToneSeenByChat } from "../ToneSeen.ts";

/** Who or what the person writes to in one account: a chat, or a mail address in small letters. */
export interface WritingPlace {
  readonly accountId: string;
  readonly receiver: string;
  readonly name: string;
  readonly kind: "person" | "group" | "mail";
}

/** Someone who is close to a receiver, whom the person may write to in the same way. */
export interface CloseReceiver {
  readonly receiver: string;
  readonly name: string;
}

/** What kind of receiver a mail address is, as people write to each in another way. */
export type MailKind = "a colleague" | "a company" | "a private address";

/** A message in the name of the person, with only its own words. */
export interface OwnMessageText {
  readonly id: string;
  readonly text: string;
}

/** How the person writes, in the accounts a connection may read. */
export interface ScopedWriting {
  /** Whether a mail address is one of the person's own. */
  isOwnAddress(address: string): boolean;
  /**
   * Finds who gets an answer to a mail, which is not always who wrote last. Nothing for the
   * person's own mail.
   */
  findMailPlace(id: string): WritingPlace | undefined;
  /** Whether an id is of a chat, also of one that has no place to write in a tone. */
  isChat(id: string): boolean;
  /** Finds the chat an id is of. Nothing for a chat the person has with themselves or a bot. */
  findChatPlace(id: string): WritingPlace | undefined;
  /** What was sent in the person's name in a chat last, newest first. */
  listOwnMessages(chatId: string): ReadonlyArray<OwnMessageText>;
  /**
   * Finds other chats, the closest first: of who is in the same small chats as somebody, and then
   * those of the same kind the person writes in most.
   */
  listCloseChats(place: WritingPlace): ReadonlyArray<CloseReceiver>;
  /** Finds who has a mail address at the same company, unless that is the person's own. */
  listCloseAddresses(place: WritingPlace): ReadonlyArray<CloseReceiver>;
  /** Tells a colleague, another company or shop, and a private address apart. */
  readMailKind(accountId: string, address: string): MailKind;
  /** Leaves out what an assistant wrote as it was, or only what the person never saw of that. */
  leaveOutAssistants(
    accountId: string,
    messages: ReadonlyArray<OwnMessageText>,
    options?: { readonly isSeenKept: boolean },
  ): ReadonlyArray<OwnMessageText>;
  /** What the person said about someone they hardly wrote to yet. */
  readTone(place: WritingPlace): string | undefined;
  keepTone(place: WritingPlace, words: string): void;
  /** Whether this chat of the assistant saw already how the person writes there. */
  isToneSeen(place: WritingPlace): boolean;
  noteToneSeen(place: WritingPlace): void;
}

const TEXTS_READ = 40;
const nameReceiver = ({ accountId, receiver, kind }: WritingPlace) =>
  kind === "mail" ? `${accountId} ${receiver}` : receiver;
const CLOSE_RECEIVERS = 5;
/** A few more than are needed, as some are with a bot or the person themselves. */
const CHATS_COMPARED = 10;
const MOST_PEOPLE_IN_SMALL_CHAT = 15;
const LATELY_MS = 90 * DAY_MS;
/** Shorter texts can be the same by chance when only a part of them is. */
const LONG_ENOUGH_TO_TELL = 20;

function listOwnMessages(db: DatabaseSync, chatId: string): ReadonlyArray<OwnMessageText> {
  const rows = sqlAll<BodyRow & { readonly id: string }>(
    db,
    `SELECT i.id, i.snippet, b.rich_codec, b.rich_ir_blob
     FROM items i LEFT JOIN item_blobs b ON b.item_rowid = i.rowid
     WHERE i.container_id = ? AND (i.flags_mask & ${String(SELF_FLAG | DELETED_FLAG)}) = ${String(SELF_FLAG)}
       AND ${IS_NOT_UNSENT_SQL}
     ORDER BY i.created_at DESC LIMIT ${String(TEXTS_READ)}`,
    chatId,
  );
  return rows
    .map((row) => ({ id: row.id, text: readOwnWords(row) }))
    .filter(({ text }) => text !== "");
}

function findChatPlace(
  store: StoreDb,
  accountIds: ReadonlyArray<string>,
  id: string,
): WritingPlace | undefined {
  const chat = findChatOf(store, accountIds, id);
  if (chat === undefined || isChatWithSelf(store, chat.id)) return undefined;
  const isShared = sqlGet(
    store.db,
    `SELECT 1 FROM containers c WHERE c.id = ? AND ${IS_SHOWN_SHARED_CHAT_SQL}`,
    chat.id,
  );
  const isWithBot = sqlGet(
    store.db,
    `SELECT 1 FROM identity_endpoints e JOIN chat_people p
       ON p.account_id = e.account_id AND p.person_key = lower(e.value_norm) AND p.is_bot = 1
     WHERE e.dm_id = ?`,
    chat.id,
  );
  if (isWithBot !== undefined) return undefined;
  const kind = isShared === undefined ? "person" : "group";
  return { accountId: chat.accountId, receiver: chat.id, name: chat.name, kind };
}

function findMailPlace(
  store: StoreDb,
  accountIds: ReadonlyArray<string>,
  id: string,
): WritingPlace | undefined {
  const person = findMailReceiver(store, accountIds, id);
  if (person === undefined) return undefined;
  const { accountId, address, name } = person;
  const receiver = address.toLowerCase();
  if (queryOwnMailAddresses(store.db).has(receiver)) return undefined;
  return { accountId, receiver, name: name || address, kind: "mail" };
}

/** Reads who wrote in which shared chats lately, in one account. */
function readAuthorsByChat(
  db: DatabaseSync,
  accountId: string,
): ReadonlyMap<string, ReadonlySet<string>> {
  const rows = sqlAll<{ readonly chatId: string; readonly author: string }>(
    db,
    `SELECT i.container_id AS chatId, i.sender_subject_id AS author FROM items i
     JOIN containers c ON c.id = i.container_id AND ${IS_SHOWN_SHARED_CHAT_SQL}
     WHERE i.account_id = ? AND i.created_at > unixepoch('now') * 1000 - ${String(LATELY_MS)}
       AND (i.flags_mask & ${String(SELF_FLAG | DELETED_FLAG)}) = 0
     GROUP BY i.container_id, i.sender_subject_id`,
    accountId,
  );
  const authors = new Map<string, Set<string>>();
  for (const { chatId, author } of rows) {
    const inChat = authors.get(chatId) ?? new Set();
    authors.set(chatId, inChat.add(toPersonKey(author)));
  }
  return authors;
}

/** Finds the direct chats with those who write in the same small chats as somebody. */
function listChatsOfTeammates(db: DatabaseSync, place: WritingPlace): ReadonlyArray<CloseReceiver> {
  const chats = sqlAll<CloseReceiver & { readonly person: string }>(
    db,
    `SELECT c.id AS receiver, c.name, e.value_norm AS person FROM identity_endpoints e
     JOIN containers c ON c.id = e.dm_id AND c.is_included = 1
     WHERE e.account_id = ?`,
    place.accountId,
  );
  const wanted = chats.find(({ receiver }) => receiver === place.receiver);
  if (wanted === undefined) return [];
  const wantedKey = toPersonKey(wanted.person);
  const shared = new Map<string, number>();
  for (const authors of readAuthorsByChat(db, place.accountId).values()) {
    if (!authors.has(wantedKey) || authors.size > MOST_PEOPLE_IN_SMALL_CHAT) continue;
    for (const author of authors) shared.set(author, (shared.get(author) ?? 0) + 1);
  }
  const countShared = ({ person }: { readonly person: string }) =>
    shared.get(toPersonKey(person)) ?? 0;
  return chats
    .filter((chat) => chat !== wanted && countShared(chat) > 0)
    .toSorted((a, b) => countShared(b) - countShared(a))
    .slice(0, CLOSE_RECEIVERS);
}

/** Finds the other chats of the same kind in an account that the person wrote in most lately. */
function listBusiestChats(store: StoreDb, place: WritingPlace): ReadonlyArray<CloseReceiver> {
  const ids = sqlAll<{ readonly id: string }>(
    store.db,
    `SELECT c.id FROM items i JOIN containers c ON c.id = i.container_id AND c.is_included = 1
     WHERE i.account_id = ? AND c.id != ? AND (i.flags_mask & ${String(SELF_FLAG)}) != 0
       AND i.created_at > unixepoch('now') * 1000 - ${String(LATELY_MS)}
       AND (${IS_SHOWN_SHARED_CHAT_SQL}) = ${place.kind === "group" ? "1" : "0"}
     GROUP BY c.id ORDER BY count(*) DESC LIMIT ${String(CHATS_COMPARED)}`,
    place.accountId,
    place.receiver,
  );
  return ids
    .flatMap(({ id }) => findChatPlace(store, [place.accountId], id) ?? [])
    .filter(({ kind }) => kind === place.kind)
    .slice(0, CLOSE_RECEIVERS);
}

const readDomain = (address: string) => address.slice(address.lastIndexOf("@") + 1).toLowerCase();

function readMailKind(db: DatabaseSync, accountId: string, address: string): MailKind {
  if (isLikelyPersonalMailAddress(address)) return "a private address";
  const sql = `SELECT address FROM accounts WHERE id = ?`;
  const own = sqlGet<{ readonly address: string }>(db, sql, accountId);
  return readDomain(own?.address ?? "") === readDomain(address) ? "a colleague" : "a company";
}

function listCloseAddresses(
  db: DatabaseSync,
  { accountId, receiver }: WritingPlace,
): ReadonlyArray<CloseReceiver> {
  if (readMailKind(db, accountId, receiver) !== "a company") return [];
  const domain = readDomain(receiver);
  return readSearchShelf(db)
    .people.filter((person) => person.accountId === accountId && person.source === "mail")
    .map(({ email = "", name, lastSeenMs }) => ({
      receiver: email.toLowerCase(),
      name,
      lastSeenMs,
    }))
    .filter((one) => one.receiver !== receiver && readDomain(one.receiver) === domain)
    .toSorted((a, b) => b.lastSeenMs - a.lastSeenMs)
    .slice(0, CLOSE_RECEIVERS);
}

/** Leaves only the letters and digits, as sending changes the looks of a text. */
const readLetters = (text: string) => foldText(text).replaceAll(/[^\p{L}\p{N}]/gu, "");

function leaveOutAssistants(
  db: DatabaseSync,
  accountId: string,
  messages: ReadonlyArray<OwnMessageText>,
  { isSeenKept } = { isSeenKept: false },
): ReadonlyArray<OwnMessageText> {
  const written = sqlAll<{ readonly text: string }>(
    db,
    `SELECT closing_text AS text FROM drafts
     WHERE account_id = ? AND agent_id != 'local-user' AND state = 'approved'
       AND is_text_changed_here = 0 AND closing_text != ''
       AND (NOT ? OR EXISTS (SELECT 1 FROM outbox o WHERE o.payload_json ->> '$.inboxId' = inbox_id
         AND o.payload_json ->> '$.sentByAgent' = 1))`,
    accountId,
    Number(isSeenKept),
  ).map(({ text }) => readLetters(text));
  const isByAssistant = (text: string) => {
    const letters = readLetters(text);
    const isLong = letters.length >= LONG_ENOUGH_TO_TELL;
    return written.some(
      (one) =>
        one === letters ||
        (isLong && one.includes(letters)) ||
        (one.length >= LONG_ENOUGH_TO_TELL && letters.startsWith(one)),
    );
  };
  return messages.filter(({ text }) => !isByAssistant(text));
}

/** Opens how the person writes, for the accounts of one connection. */
export function openScopedWriting(
  store: StoreDb,
  accountIds: ReadonlyArray<string>,
  toneSeen: ToneSeenByChat,
): ScopedWriting {
  const { db } = store;
  return {
    findMailPlace: (id) => findMailPlace(store, accountIds, id),
    isOwnAddress: (address) => queryOwnMailAddresses(db).has(address.toLowerCase()),
    isChat: (id) => findChatOf(store, accountIds, id) !== undefined,
    findChatPlace: (id) => findChatPlace(store, accountIds, id),
    listOwnMessages: (chatId) => listOwnMessages(db, chatId),
    listCloseChats: (place) => [
      ...(place.kind === "person" ? listChatsOfTeammates(db, place) : []),
      ...listBusiestChats(store, place),
    ],
    listCloseAddresses: (place) => listCloseAddresses(db, place),
    readMailKind: (accountId, address) => readMailKind(db, accountId, address),
    leaveOutAssistants: (accountId, messages, options) =>
      leaveOutAssistants(db, accountId, messages, options),
    readTone: ({ accountId, receiver }) =>
      sqlGet<{ readonly words: string }>(
        db,
        `SELECT words FROM receiver_tones WHERE account_id = ? AND receiver = ?`,
        accountId,
        receiver,
      )?.words,
    keepTone: ({ accountId, receiver }, words) => {
      db.prepare(
        `INSERT INTO receiver_tones(account_id, receiver, words) VALUES (?, ?, ?)
         ON CONFLICT (account_id, receiver) DO UPDATE SET words = excluded.words`,
      ).run(accountId, receiver, words);
    },
    isToneSeen: (place) => toneSeen.has(nameReceiver(place)),
    noteToneSeen: (place) => toneSeen.note(nameReceiver(place)),
  };
}
