import { sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { isChatAccountPaused, noteChatProblem, syncChatConversation } from "./chatAccountSync.ts";
import { readChatContainerMeta, updateChatContainerMeta } from "./chatContainerMeta.ts";
import { refreshChatUnread, storeChatPage, storeChatThread } from "./chatConversationSync.ts";
import type { ChatConversationRef, ChatPosition, ListedChatConversation } from "./chatDriver.ts";
import {
  awaitChatConversation,
  findReachableChatConversation,
  noteChatConversationOpened,
  type ReachableChatConversation,
} from "./chatOpenedConversations.ts";

/** Names a listed conversation to its provider. */
export function toConversationRef(listed: ListedChatConversation): ChatConversationRef {
  return {
    externalId: listed.container.externalId,
    workspaceTeamId: listed.workspaceTeamId,
  };
}

/** Finds a conversation that can be reached now, or nothing while its account is paused. */
export function findUsableConversation(containerId: string): ReachableChatConversation | undefined {
  const conversation = findReachableChatConversation(containerId);
  if (conversation === undefined) return undefined;
  return isChatAccountPaused(conversation.driver.accountId) ? undefined : conversation;
}

function readNewestMessage(store: StoreDb, containerId: string): ChatPosition | undefined {
  const row = sqlGet<{ readonly external_id: string; readonly created_at: number }>(
    store.db,
    `SELECT external_id, created_at FROM items
     WHERE container_id = ? AND parent_item_id IS NULL AND external_id != ''
       AND id NOT LIKE 'msg-local-%'
     ORDER BY created_at DESC, external_id DESC LIMIT 1`,
    containerId,
  );
  return row === undefined ? undefined : { externalId: row.external_id, ms: row.created_at };
}

/** What a refresh changed, and the moment from which it left no message out. */
export interface ChatRefresh {
  readonly changed: boolean;
  readonly completeFromMs: number;
}

const NOT_REFRESHED: ChatRefresh = { changed: false, completeFromMs: Number.POSITIVE_INFINITY };

/** Downloads the conversation the person just opened. */
export async function refreshOpenedChat(store: StoreDb, containerId: string): Promise<ChatRefresh> {
  noteChatConversationOpened(containerId);
  const conversation = findUsableConversation(containerId);
  if (conversation === undefined) return NOT_REFRESHED;
  const refresh = await syncChatConversation(store, conversation.driver, conversation.listed);
  if (refresh.changed) store.bumpRevision();
  return refresh;
}

/** Downloads the replies of the thread the person just opened. */
export async function refreshOpenedThread(
  store: StoreDb,
  containerId: string,
  parentId: string,
): Promise<ChatRefresh> {
  const conversation = findUsableConversation(containerId);
  if (conversation === undefined) awaitChatConversation(containerId);
  if (conversation === undefined || parentId.startsWith("msg-local-")) return NOT_REFRESHED;
  const { driver, listed } = conversation;
  if (driver.fetchThread === undefined) return refreshOpenedChat(store, containerId);
  const root = sqlGet<{ readonly external_id: string }>(
    store.db,
    `SELECT external_id FROM items WHERE id = ? AND container_id = ?`,
    parentId,
    containerId,
  );
  if (root === undefined) return NOT_REFRESHED;
  const page = await driver.fetchThread(toConversationRef(listed), root.external_id);
  const changed = storeChatThread(store, driver, { listed, page });
  if (changed) store.bumpRevision();
  return { changed, completeFromMs: page.completeFromMs };
}

/** Has a thread that failed to load asked for again once its account answers, unless refused. */
export function retryOpenedThreadLater(containerId: string, err: unknown): boolean {
  const conversation = findReachableChatConversation(containerId);
  if (conversation === undefined) return false;
  if (noteChatProblem(conversation.driver.accountId, err) === "refused") return false;
  awaitChatConversation(containerId);
  return true;
}

/** Downloads messages from before the oldest one shown, and returns whether anything changed. */
export async function loadOlderChatMessages(store: StoreDb, containerId: string): Promise<boolean> {
  const conversation = findUsableConversation(containerId);
  if (conversation === undefined) {
    throw new Error("Earlier messages are only available while Airdust is connected.");
  }
  const { driver, listed } = conversation;
  const fromMs = readChatContainerMeta(store, containerId).completeFromMs;
  if (fromMs === undefined) return (await refreshOpenedChat(store, containerId)).changed;
  if (fromMs === 0) return false;
  const page = await driver.fetchOlderMessages(toConversationRef(listed), { ms: fromMs });
  const changed = storeChatPage(store, driver, { listed, page, isOlderPage: true });
  if (changed) store.bumpRevision();
  return changed;
}

/** Marks a conversation read here, and returns whether it was unread. */
export function markChatRead(store: StoreDb, containerId: string): boolean {
  const newest = readNewestMessage(store, containerId);
  if (newest === undefined) return false;
  const readMs = readChatContainerMeta(store, containerId).localReadMs ?? 0;
  if (newest.ms > readMs) {
    updateChatContainerMeta(store, containerId, { localReadMs: newest.ms });
  }
  const changed = refreshChatUnread(store, containerId, false);
  if (changed) store.bumpRevision();
  return changed;
}

/** Marks a conversation read in Teams or Slack too, unless it already is. */
export async function markProviderChatRead(store: StoreDb, containerId: string): Promise<void> {
  const conversation = findUsableConversation(containerId);
  const newest = readNewestMessage(store, containerId);
  if (conversation === undefined || newest === undefined) return;
  const { providerReadMs } = readChatContainerMeta(store, containerId);
  if (providerReadMs !== undefined && providerReadMs >= newest.ms) return;
  await conversation.driver.markRead(toConversationRef(conversation.listed), newest);
  updateChatContainerMeta(store, containerId, { providerReadMs: newest.ms });
}
