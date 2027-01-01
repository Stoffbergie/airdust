import { KnownFailure } from "@airdust/shared/app/knownFailure";

import { sqlAll } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { updateChatContainerMeta } from "../chat/list/chatContainerMeta.ts";
import { ChatEditRefusal } from "../chat/messages/chatEditRefusal.ts";
import {
  buildChatContainerId,
  isChatContainerActive,
} from "../chat/store/list/chatContainerStore.ts";
import type { ChatDriver, ChatListing } from "../chat/sync/chatDriver.ts";
import { listKeptChatIds, toWhatsAppChatId } from "./whatsappChats.ts";
import { fetchWhatsAppFile } from "./whatsappFiles.ts";
import { readWhatsAppChats, type WhatsAppSession } from "./whatsappFolder.ts";
import {
  findListedChatId,
  findWhatsAppChat,
  listWhatsAppChatsNow,
  readWhatsAppListing,
} from "./whatsappListing.ts";
import { createWhatsAppPeopleReader } from "./whatsappMembers.ts";
import { readWhatsAppPage, type WhatsAppAccount } from "./whatsappPages.ts";
import { readWhatsAppPeople } from "./whatsappPeople.ts";
import { readWhatsAppSeen } from "./whatsappSeen.ts";
import { openWhatsAppMessage } from "./window/whatsappEdit.ts";
import { markReadInWhatsApp, reactInWhatsApp } from "./window/whatsappWindowChanges.ts";

/**
 * Lists chats WhatsApp does not have: from before it started over, or only just opened here. One it
 * has and keeps to itself is not among them, so that it is not readable here either.
 */
function listOtherChats(
  store: StoreDb,
  { session, startedOverAtMs }: WhatsAppAccount,
): ReadonlyArray<string> {
  const { keptIds } = readWhatsAppListing(store, session);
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
    conversations: [...listWhatsAppChatsNow(store, account.session).values()].map(
      (chat) => chat.listed,
    ),
    isComplete: true,
    protectedExternalIds: listOtherChats(store, account),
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
    throw new KnownFailure("This chat is locked or hidden in WhatsApp. Open it there.");
  });
  const known = [...listWhatsAppChatsNow(store, session).values()].find(
    ({ listed }) => listed.container.identity.value === personId,
  );
  if (known !== undefined) return { externalId: known.listed.container.externalId };
  const externalId = toWhatsAppChatId(personId);
  updateChatContainerMeta(store, buildChatContainerId(session.accountId, externalId), {
    latestMs: 0,
  });
  return { externalId };
}

/** Whether a chat is on, under this id and under the one WhatsApp lists it by now. */
function isListedChatActive(store: StoreDb, session: WhatsAppSession, givenId: string): boolean {
  const { accountId } = session;
  return [givenId, findListedChatId(store, session, givenId) ?? givenId].every((externalId) =>
    isChatContainerActive(store, accountId, buildChatContainerId(accountId, externalId)),
  );
}

/** Reads the chats WhatsApp keeps on this Mac. Never writes in what WhatsApp keeps. */
export function createWhatsAppDriver(store: StoreDb, account: WhatsAppAccount): ChatDriver {
  const { session } = account;
  const { accountId, selfId } = session;
  const findPlace = (externalId: string) => ({
    externalId,
    known: findWhatsAppChat(store, session, externalId),
  });
  const isChatActive = (externalId: string) => isListedChatActive(store, session, externalId);
  return {
    source: "whatsapp",
    accountId,
    selfId,
    isSelf: (senderSubjectId) => senderSubjectId.toLowerCase() === selfId,
    listConversations: async () => listConversations(store, account),
    fetchMessages: (conversation) => readWhatsAppPage(store, account, conversation),
    fetchOlderMessages: (conversation, before) =>
      readWhatsAppPage(store, account, conversation, before.ms),
    fetchPresence: async () => undefined,
    ...createWhatsAppPeopleReader(
      session,
      (externalId) => findWhatsAppChat(store, session, externalId)?.sessionKeys ?? [],
    ),
    fetchSeen: async ({ externalId }) =>
      readWhatsAppSeen(session, findWhatsAppChat(store, session, externalId)?.sessionKeys ?? []),
    fetchFile: fetchWhatsAppFile,
    openConversation: async (personIds) => openConversation(store, session, personIds),
    markRead: ({ externalId }, { ms: upToMs }) =>
      markReadInWhatsApp(session, findPlace(externalId), {
        upToMs,
        mayTell: () => isChatActive(externalId),
      }),
    reactionKeyOf: (emoji) => emoji,
    takesOneReaction: true,
    setReaction: ({ externalId }, reachesId, change) =>
      reactInWhatsApp({
        session,
        place: { ...findPlace(externalId), reachesId },
        emoji: change.key,
        isOn: change.isOn,
        isWanted: change.isWanted ?? (() => true),
        keepsOthers: change.keepsOthers === true,
        mayReact: () => {
          change.beforeAttempt?.();
          return store.allowSend && isChatActive(externalId);
        },
      }),
    openForEditing: async ({ externalId }, { externalId: messageId }, beforeAttempt) =>
      openWhatsAppMessage({
        session,
        place: findPlace(externalId),
        messageId,
        mayChange: () => {
          beforeAttempt();
          return store.allowSend && isChatActive(externalId);
        },
      }),
    deleteMessage: refuseChange,
  };
}
