// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeTimersPromises from "node:timers/promises";

import { sqlAll, sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { readChatContainerMeta, updateChatContainerMeta } from "../chatContainerMeta.ts";
import { buildChatContainerId } from "../chatContainerStore.ts";
import type {
  ChatConversationRef,
  ChatDriver,
  ChatListing,
  ChatMessagePage,
} from "../chatDriver.ts";
import { ChatEditRefusal } from "../chatEditRefusal.ts";
import { findMissingChatMessages } from "../chatMessageStore.ts";
import { findOldestChange, readWatchedMessages, type WatchedMessages } from "./whatsappChanges.ts";
import {
  hasNewSession,
  listKeptChatIds,
  listWhatsAppChats,
  toWhatsAppChatId,
  type WhatsAppChat,
} from "./whatsappChats.ts";
import { readDatabaseStamp, toAppleSeconds } from "./whatsappDatabase.ts";
import { fetchWhatsAppFile } from "./whatsappFiles.ts";
import {
  readWhatsAppChats,
  requireWhatsAppAccess,
  whatsAppChatsPath,
  type WhatsAppSession,
} from "./whatsappFolder.ts";
import { createWhatsAppPeopleReader } from "./whatsappMembers.ts";
import { dropWrittenMessages, readWhatsAppMessages } from "./whatsappMessage.ts";
import { readWhatsAppContactsStamp, readWhatsAppPeople } from "./whatsappPeople.ts";
import { recogniseSent } from "./whatsappSent.ts";

const NEWEST = Number.MAX_SAFE_INTEGER;

/** For a chat WhatsApp no longer has. That says nothing about the messages Airdust still has. */
const NOTHING_THERE: ChatMessagePage = {
  messages: [],
  completeFromMs: 0,
  findDeleted: () => [],
};

/** The person's account, and from when on WhatsApp's own database is the whole truth. */
export interface WhatsAppAccount {
  readonly session: WhatsAppSession;
  /**
   * When WhatsApp last started over with an empty database. What is stored from before stays, also
   * when WhatsApp no longer has it.
   */
  readonly startedOverAtMs: number;
}

type ChatsById = ReadonlyMap<string, WhatsAppChat>;

interface LastListing {
  readonly key: string;
  readonly chats: ChatsById;
  /** Chats that are locked or hidden in WhatsApp. */
  readonly keptIds: ReadonlySet<string>;
  /** When the first muted chat makes itself heard again. */
  readonly endsAtMs: number;
}

const lastListings = new Map<string, LastListing>();
/** What the watched messages of each chat looked like when they were last stored. */
const storedMessages = new Map<string, WatchedMessages>();

/** Forgets which chats there are, once nobody uses WhatsApp in Airdust anymore. */
export function forgetWhatsAppChats(): void {
  lastListings.clear();
  storedMessages.clear();
}

function readWorkspaceName(store: StoreDb, accountId: string): string {
  const sql = `SELECT label FROM accounts WHERE id = ?`;
  return sqlGet<{ readonly label: string }>(store.db, sql, accountId)?.label || "WhatsApp";
}

function listStoredIds(store: StoreDb, accountId: string): ReadonlySet<string> {
  const sql = `SELECT external_id AS id FROM containers WHERE account_id = ?`;
  return new Set(sqlAll<{ readonly id: string }>(store.db, sql, accountId).map(({ id }) => id));
}

/** Lists the chats, from memory while WhatsApp wrote nothing since and no muted chat is due. */
function readListing(store: StoreDb, session: WhatsAppSession): LastListing {
  const { accountId } = session;
  const workspaceName = readWorkspaceName(store, accountId);
  requireWhatsAppAccess();
  const stamps = [readDatabaseStamp(whatsAppChatsPath()), readWhatsAppContactsStamp()];
  const key = [workspaceName, session.storeId, ...stamps].join(" ");
  const last = lastListings.get(accountId);
  if (last?.key === key && Date.now() < last.endsAtMs) return last;
  const storedIds = listStoredIds(store, accountId);
  const { chats, keptIds } = readWhatsAppChats(session, (db) => {
    const people = readWhatsAppPeople(db, session);
    return {
      chats: listWhatsAppChats(db, people, { accountId, workspaceName }, storedIds),
      keptIds: listKeptChatIds(db, people),
    };
  });
  const muteEndsMs = [...chats.values()].map(({ mutedUntilMs }) => mutedUntilMs);
  const endsAtMs = Math.min(...muteEndsMs.filter((ms) => ms > Date.now()));
  const listing = { key, chats, keptIds, endsAtMs };
  lastListings.set(accountId, listing);
  return listing;
}

function listChats(store: StoreDb, session: WhatsAppSession): ChatsById {
  return readListing(store, session).chats;
}

/**
 * Finds the id a chat is listed under now, unless WhatsApp does not show it. It is another one once
 * two chats turned out to be with the same person.
 */
export function findListedChatId(
  store: StoreDb,
  session: WhatsAppSession,
  externalId: string,
): string | undefined {
  const chats = listChats(store, session);
  if (chats.has(externalId)) return externalId;
  const merged = [...chats.values()].find(({ chatIds }) => chatIds.includes(externalId));
  return merged?.listed.container.externalId;
}

/**
 * Lists chats WhatsApp does not have: from before it started over, or only just opened here. One it
 * has and keeps to itself is not among them, so that it is not readable here either.
 */
function listOtherChats(
  store: StoreDb,
  { session, startedOverAtMs }: WhatsAppAccount,
): ReadonlyArray<string> {
  const { keptIds } = readListing(store, session);
  const others = sqlAll<{ readonly external_id: string }>(
    store.db,
    `SELECT external_id FROM containers
     WHERE account_id = ? AND COALESCE(json_extract(meta_json, '$.latestMs'), 0) < ?`,
    session.accountId,
    Math.max(startedOverAtMs, 1),
  );
  return others.map((row) => row.external_id).filter((id) => !keptIds.has(id));
}

function listConversations(store: StoreDb, account: WhatsAppAccount): ChatListing {
  return {
    conversations: [...listChats(store, account.session).values()].map((chat) => chat.listed),
    isComplete: true,
    protectedExternalIds: listOtherChats(store, account),
  };
}

interface ListedActivity {
  readonly containerId: string;
  readonly activityKey: string | undefined;
}

/**
 * Whether messages came in with another session. The older ones of that session are not here yet,
 * so the chat has to be read from the newest message back once more.
 */
function hasMoreSessions(store: StoreDb, { containerId, activityKey }: ListedActivity): boolean {
  const { activityKey: before } = readChatContainerMeta(store, containerId);
  return before !== undefined && activityKey !== undefined && hasNewSession(before, activityKey);
}

/**
 * Finds the oldest message in Airdust that changed since it was stored. After a start that is not
 * known, so it is the oldest one that is watched when anything in the chat changed.
 */
function findChange(store: StoreDb, now: WatchedMessages, chat: ListedActivity): number {
  const { completeFromMs, activityKey } = readChatContainerMeta(store, chat.containerId);
  if (completeFromMs === undefined) return Number.POSITIVE_INFINITY;
  const isSame = activityKey === chat.activityKey;
  const before = storedMessages.get(chat.containerId) ?? (isSame ? now : undefined);
  return findOldestChange(before, now, toAppleSeconds(completeFromMs));
}

/** Reads one page, after giving everything else a turn, because nothing here waits by itself. */
async function fetchPage(
  store: StoreDb,
  { session, startedOverAtMs }: WhatsAppAccount,
  { externalId }: ChatConversationRef,
  beforeMs = NEWEST,
): Promise<ChatMessagePage> {
  await NodeTimersPromises.setImmediate();
  const chat = listChats(store, session).get(externalId);
  if (chat === undefined) return NOTHING_THERE;
  const { sessionKeys } = chat;
  const containerId = buildChatContainerId(session.accountId, externalId);
  const activity = { containerId, activityKey: chat.listed.activityKey };
  const startsOver = beforeMs === NEWEST && hasMoreSessions(store, activity);
  const { messages, completeFromMs, watched } = readWhatsAppChats(session, (db) => {
    const reader = { db, people: readWhatsAppPeople(db, session), session, sessionKeys };
    if (beforeMs !== NEWEST)
      return { ...readWhatsAppMessages(reader, beforeMs), watched: undefined };
    const watched = readWatchedMessages(db, sessionKeys);
    const reachesSeconds = startsOver ? undefined : findChange(store, watched, activity);
    return { ...readWhatsAppMessages(reader, beforeMs, reachesSeconds), watched };
  });
  return {
    messages: recogniseSent(store, { ...session, containerId, chatIds: chat.chatIds }, messages),
    completeFromMs,
    onStored: () => {
      if (watched !== undefined) storedMessages.set(containerId, watched);
    },
    findDeleted: (target) => {
      const missing = findMissingChatMessages(store, target, {
        fromMs: Math.max(completeFromMs, startedOverAtMs),
        beforeMs,
        externalIds: new Set(messages.map((message) => message.externalId)),
      });
      if (missing.length === 0) return [];
      return readWhatsAppChats(session, (db) => dropWrittenMessages(db, missing));
    },
    startsOver,
  };
}

function refuseChange(): Promise<never> {
  return Promise.reject(new ChatEditRefusal({ message: "It can only be changed in WhatsApp." }));
}

/**
 * Names the chat with someone, by their number once WhatsApp knows it. One that is new, or was
 * deleted, is in WhatsApp as soon as something is written there, and stays in Airdust until then.
 */
async function openConversation(
  store: StoreDb,
  session: WhatsAppSession,
  [givenId = ""]: ReadonlyArray<string>,
) {
  const personId = readWhatsAppChats(session, (db) => {
    const people = readWhatsAppPeople(db, session);
    const id = people.idOf(givenId);
    if (!listKeptChatIds(db, people).has(toWhatsAppChatId(id))) return id;
    throw new Error("This chat is locked or hidden in WhatsApp. Open it there.");
  });
  const known = [...listChats(store, session).values()].find(
    ({ listed }) => listed.container.identity.value === personId,
  );
  if (known !== undefined) return { externalId: known.listed.container.externalId };
  const externalId = toWhatsAppChatId(personId);
  updateChatContainerMeta(store, buildChatContainerId(session.accountId, externalId), {
    latestMs: 0,
  });
  return { externalId };
}

/** Reads the chats WhatsApp keeps on this Mac. Never writes in what WhatsApp keeps. */
export function createWhatsAppDriver(store: StoreDb, account: WhatsAppAccount): ChatDriver {
  const { accountId, selfId } = account.session;
  return {
    source: "whatsapp",
    accountId,
    selfId,
    isSelf: (senderSubjectId) => senderSubjectId.toLowerCase() === selfId,
    listConversations: async () => listConversations(store, account),
    fetchMessages: (conversation) => fetchPage(store, account, conversation),
    fetchOlderMessages: (conversation, before) =>
      fetchPage(store, account, conversation, before.ms),
    fetchPresence: async () => undefined,
    ...createWhatsAppPeopleReader(
      account.session,
      (externalId) => listChats(store, account.session).get(externalId)?.sessionKeys ?? [],
    ),
    fetchFile: fetchWhatsAppFile,
    openConversation: async (personIds) => openConversation(store, account.session, personIds),
    markRead: async () => undefined,
    reactionKeyOf: () => undefined,
    setReaction: refuseChange,
    openForEditing: refuseChange,
    deleteMessage: refuseChange,
  };
}
