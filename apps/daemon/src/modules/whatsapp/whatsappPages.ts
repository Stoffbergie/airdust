// @effect-diagnostics nodeBuiltinImport:off
import * as NodeTimersPromises from "node:timers/promises";

import type { StoreDb } from "../../store/StoreDb.ts";
import { readChatContainerMeta } from "../chat/list/chatContainerMeta.ts";
import { buildChatContainerId } from "../chat/store/list/chatContainerStore.ts";
import { findMissingChatMessages } from "../chat/store/messages/chatMessageStore.ts";
import type { ChatConversationRef, ChatMessagePage } from "../chat/sync/chatDriver.ts";
import { readAddedNames } from "./addedNames.ts";
import { findOldestChange, readWatchedMessages, type WatchedMessages } from "./whatsappChanges.ts";
import { hasNewAddedName, hasNewReading, hasNewSession } from "./whatsappChats.ts";
import { toAppleSeconds } from "./whatsappDatabase.ts";
import { readWhatsAppChats, type WhatsAppSession } from "./whatsappFolder.ts";
import { findWhatsAppChat } from "./whatsappListing.ts";
import { dropWrittenMessages, readWhatsAppMessages } from "./whatsappMessage.ts";
import { readWhatsAppPeople } from "./whatsappPeople.ts";
import { recogniseSent } from "./window/whatsappSent.ts";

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

/** What the watched messages of each chat looked like when they were last stored. */
const storedMessages = new Map<string, WatchedMessages>();

/** Forgets that, once nobody uses WhatsApp in Airdust anymore. */
export function forgetWatchedMessages(): void {
  storedMessages.clear();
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
 * known, so it is the oldest one that is watched when anything in the chat changed. With another
 * name for the person, or another way to read messages, it is the oldest one there is.
 */
function findChange(store: StoreDb, now: WatchedMessages, chat: ListedActivity): number {
  const { completeFromMs, activityKey } = readChatContainerMeta(store, chat.containerId);
  if (completeFromMs === undefined) return Number.POSITIVE_INFINITY;
  const fromSeconds = toAppleSeconds(completeFromMs);
  const keys = [activityKey ?? "", chat.activityKey ?? ""] as const;
  if (hasNewAddedName(...keys) || hasNewReading(...keys)) return fromSeconds;
  const isSame = activityKey === chat.activityKey;
  const before = storedMessages.get(chat.containerId) ?? (isSame ? now : undefined);
  return findOldestChange(before, now, fromSeconds);
}

/** Reads one page, after giving everything else a turn, because nothing here waits by itself. */
export async function readWhatsAppPage(
  store: StoreDb,
  { session, startedOverAtMs }: WhatsAppAccount,
  { externalId }: ChatConversationRef,
  beforeMs = NEWEST,
): Promise<ChatMessagePage> {
  await NodeTimersPromises.setImmediate();
  const chat = findWhatsAppChat(store, session, externalId);
  if (chat === undefined) return NOTHING_THERE;
  const { sessionKeys } = chat;
  const containerId = buildChatContainerId(session.accountId, externalId);
  const activity = { containerId, activityKey: chat.listed.activityKey };
  const startsOver = beforeMs === NEWEST && hasMoreSessions(store, activity);
  const { messages, completeFromMs, joinedIds, watched } = readWhatsAppChats(session, (db) => {
    const people = readWhatsAppPeople(db, session, readAddedNames(session));
    const reader = { db, people, session, sessionKeys };
    if (beforeMs !== NEWEST)
      return { ...readWhatsAppMessages(reader, beforeMs), watched: undefined };
    const watched = readWatchedMessages(db, sessionKeys);
    const changedSeconds = startsOver ? undefined : findChange(store, watched, activity);
    return { ...readWhatsAppMessages(reader, beforeMs, changedSeconds), watched };
  });
  return {
    messages: recogniseSent(store, { ...session, containerId, chatIds: chat.chatIds }, messages),
    completeFromMs,
    startsOver,
    onStored: () => {
      if (watched !== undefined) storedMessages.set(containerId, watched);
    },
    findDeleted: (target) => {
      const missing = findMissingChatMessages(store, target, {
        includesReplies: true,
        fromMs: Math.max(completeFromMs, startedOverAtMs),
        beforeMs,
        externalIds: new Set(messages.map((message) => message.externalId)),
      });
      if (missing.length === 0) return [];
      const joined = missing.filter((id) => joinedIds.includes(id));
      const gone = readWhatsAppChats(session, (db) => dropWrittenMessages(db, missing));
      return [...joined, ...gone];
    },
  };
}
