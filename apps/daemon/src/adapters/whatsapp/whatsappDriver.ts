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
import { FileRefusedError } from "../chatProblem.ts";
import { findOldestChange, readWatchedMessages, type WatchedMessages } from "./whatsappChanges.ts";
import { hasNewSession, listWhatsAppChats, type WhatsAppChat } from "./whatsappChats.ts";
import { readDatabaseStamp, toAppleSeconds } from "./whatsappDatabase.ts";
import {
  readWhatsAppChats,
  requireWhatsAppAccess,
  whatsAppChatsPath,
  type WhatsAppSession,
} from "./whatsappFolder.ts";
import { createWhatsAppPeopleReader } from "./whatsappMembers.ts";
import { dropWrittenMessages, readWhatsAppMessages } from "./whatsappMessage.ts";
import { readWhatsAppContactsStamp, readWhatsAppPeople } from "./whatsappPeople.ts";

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
function listChats(store: StoreDb, session: WhatsAppSession): ChatsById {
  const { accountId } = session;
  const workspaceName = readWorkspaceName(store, accountId);
  requireWhatsAppAccess();
  const stamps = [readDatabaseStamp(whatsAppChatsPath()), readWhatsAppContactsStamp()];
  const key = [workspaceName, session.storeId, ...stamps].join(" ");
  const last = lastListings.get(accountId);
  if (last?.key === key && Date.now() < last.endsAtMs) return last.chats;
  const storedIds = listStoredIds(store, accountId);
  const chats = readWhatsAppChats(session, (db) => {
    const people = readWhatsAppPeople(db, session);
    return listWhatsAppChats(db, people, { accountId, workspaceName }, storedIds);
  });
  const muteEndsMs = [...chats.values()].map(({ mutedUntilMs }) => mutedUntilMs);
  const endsAtMs = Math.min(...muteEndsMs.filter((ms) => ms > Date.now()));
  lastListings.set(accountId, { key, chats, endsAtMs });
  return chats;
}

function listChatsFromBefore(
  store: StoreDb,
  { session, startedOverAtMs }: WhatsAppAccount,
): ReadonlyArray<string> {
  return sqlAll<{ readonly external_id: string }>(
    store.db,
    `SELECT external_id FROM containers
     WHERE account_id = ? AND COALESCE(json_extract(meta_json, '$.latestMs'), 0) < ?`,
    session.accountId,
    startedOverAtMs,
  ).map((row) => row.external_id);
}

function listConversations(store: StoreDb, account: WhatsAppAccount): ChatListing {
  return {
    conversations: [...listChats(store, account.session).values()].map((chat) => chat.listed),
    isComplete: true,
    protectedExternalIds: listChatsFromBefore(store, account),
  };
}

/**
 * Has a chat read from the newest message back once more when messages came in with another
 * session, because the older ones of that session are not here yet.
 */
function forgetReachWithNewSession(
  store: StoreDb,
  containerId: string,
  activityKey: string | undefined,
): void {
  const { activityKey: before } = readChatContainerMeta(store, containerId);
  if (before === undefined || activityKey === undefined) return;
  if (!hasNewSession(before, activityKey)) return;
  updateChatContainerMeta(store, containerId, {
    completeFromMs: undefined,
    completeToMs: undefined,
    unreadSearchedFromMs: undefined,
  });
}

/**
 * Finds the oldest message in Airdust that changed since it was stored. After a start that is not
 * known, so it is the oldest one that is watched when anything in the chat changed.
 */
function findChange(
  store: StoreDb,
  now: WatchedMessages,
  chat: { readonly containerId: string; readonly activityKey: string | undefined },
): number {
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
  const { messages, completeFromMs, watched } = readWhatsAppChats(session, (db) => {
    const reader = { db, people: readWhatsAppPeople(db, session), session, sessionKeys };
    if (beforeMs !== NEWEST)
      return { ...readWhatsAppMessages(reader, beforeMs), watched: undefined };
    const watched = readWatchedMessages(db, sessionKeys);
    const { activityKey } = chat.listed;
    forgetReachWithNewSession(store, containerId, activityKey);
    const reachesSeconds = findChange(store, watched, { containerId, activityKey });
    return { ...readWhatsAppMessages(reader, beforeMs, reachesSeconds), watched };
  });
  return {
    messages,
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
  };
}

function refuseChange(): Promise<never> {
  return Promise.reject(new ChatEditRefusal({ message: "It can only be changed in WhatsApp." }));
}

/** Reads the chats WhatsApp keeps on this Mac. Never changes them, and cannot send anything. */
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
    fetchFile: () =>
      Promise.reject(
        new FileRefusedError({ message: "WhatsApp has no such file.", isAccessGone: false }),
      ),
    markRead: async () => undefined,
    reactionKeyOf: () => undefined,
    setReaction: refuseChange,
    openForEditing: refuseChange,
    deleteMessage: refuseChange,
  };
}
