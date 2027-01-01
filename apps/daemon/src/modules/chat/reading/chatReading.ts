import type { AdapterFreshness } from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/app/knownFailure";

import { sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import {
  chatReadUpToMs,
  isCompleteSince,
  readChatContainerMeta,
  updateChatContainerMeta,
} from "../list/chatContainerMeta.ts";
import {
  awaitChatConversation,
  findReachableChatConversation,
  noteChatConversationOpened,
  type ReachableChatConversation,
} from "../list/chatOpenedConversations.ts";
import { markInboxReactionRead } from "../reactions/chatReactionNews.ts";
import { isChatContainerActive } from "../store/list/chatContainerStore.ts";
import { hasQuotedThreads, isShownFromSql } from "../store/list/shownInChannel.ts";
import { findChatThreadRoot } from "../store/messages/chatThreadRoot.ts";
import { isThreadedByQuotes } from "../store/messages/quotedThreads.ts";
import { syncChatConversation } from "../sync/chatAccountSync.ts";
import { refreshChatUnread, storeChatPage, storeChatThread } from "../sync/chatConversationSync.ts";
import type {
  ChatConversationRef,
  ChatDriver,
  ChatPosition,
  ListedChatConversation,
} from "../sync/chatDriver.ts";
import {
  type ChatProblemKind,
  classifyChatProblem,
  isExplained,
  isSignInGone,
} from "../sync/chatProblem.ts";
import { areChatRequestsPaused, isChatAccountPaused, noteChatProblem } from "../sync/chatReach.ts";
import { listUnreadThreads, markAllRepliesRead, markShownRepliesRead } from "./chatReadMarks.ts";

const MAX_THREADS_MARKED = 10;
const MAX_PAGES_PER_THREAD = 15;
const WHY_NOT_EARLIER: Record<ChatProblemKind, string> = {
  denied: "Earlier messages did not load. Airdust is not allowed to read this account.",
  signed_out: "Earlier messages did not load. The sign-in has expired.",
  rate_limited: "Earlier messages did not load. Try again in a few minutes.",
  unreachable: "Earlier messages are only available while Airdust is connected.",
  refused: "Earlier messages did not load. This account may not read them.",
};

/** Names a listed conversation to its provider. */
export function toConversationRef(listed: ListedChatConversation): ChatConversationRef {
  return {
    externalId: listed.container.externalId,
    workspaceTeamId: listed.workspaceTeamId,
  };
}

/**
 * Finds a conversation that can be reached now, or nothing while its account is paused or switched
 * off in Settings.
 */
export function findUsableConversation(
  containerId: string,
  store: StoreDb,
): ReachableChatConversation | undefined {
  const conversation = findReachableChatConversation(containerId);
  if (conversation === undefined) return undefined;
  if (isChatAccountPaused(conversation.driver.accountId)) return undefined;
  if (!isChatContainerActive(store, conversation.driver.accountId, containerId)) {
    return undefined;
  }
  return conversation;
}

/** Finds the newest message a conversation itself shows, when it is drawn from a moment on. */
export function readNewestMessage(
  store: StoreDb,
  containerId: string,
  shownFromMs = 0,
): ChatPosition | undefined {
  const row = sqlGet<{ readonly external_id: string; readonly created_at: number }>(
    store.db,
    `SELECT i.external_id, i.created_at FROM items i
     WHERE i.container_id = ?1 AND ${isShownFromSql("?2")} AND i.external_id != ''
       AND i.id NOT LIKE 'msg-local-%'
     ORDER BY i.created_at DESC, i.external_id DESC LIMIT 1`,
    containerId,
    shownFromMs,
  );
  return row === undefined ? undefined : { externalId: row.external_id, ms: row.created_at };
}

/** Finds the newest reply of a thread that its provider knows. */
export function readNewestReply(store: StoreDb, parentId: string): ChatPosition | undefined {
  const row = sqlGet<{ readonly external_id: string; readonly created_at: number }>(
    store.db,
    `SELECT external_id, created_at FROM items
     WHERE parent_item_id = ? AND id NOT LIKE 'msg-local-%'
     ORDER BY created_at DESC, external_id DESC LIMIT 1`,
    parentId,
  );
  return row === undefined ? undefined : { externalId: row.external_id, ms: row.created_at };
}

/** What a refresh changed, and the moment from which it left no message out. */
export interface ChatRefresh {
  readonly changed: boolean;
  readonly completeFromMs: number;
}

const NOT_REFRESHED: ChatRefresh = { changed: false, completeFromMs: Number.POSITIVE_INFINITY };

const WHOLE_THREAD: ChatRefresh = { changed: false, completeFromMs: 0 };

/** Downloads the conversation the person just opened. */
export async function refreshOpenedChat(store: StoreDb, containerId: string): Promise<ChatRefresh> {
  noteChatConversationOpened(containerId);
  const conversation = findUsableConversation(containerId, store);
  if (conversation === undefined) return NOT_REFRESHED;
  const refresh = await syncChatConversation(store, conversation.driver, conversation.listed);
  if (refresh.changed) store.bumpRevision();
  return refresh;
}

async function downloadThread(
  store: StoreDb,
  { driver, listed }: ReachableChatConversation,
  { channelId, parentId }: { readonly channelId: string; readonly parentId: string },
  fetchThread: NonNullable<ChatDriver["fetchThread"]>,
): Promise<ChatRefresh> {
  const { accountId } = driver;
  if (!isChatContainerActive(store, accountId, channelId)) return NOT_REFRESHED;
  const root = findChatThreadRoot(store, { channelId, accountId, parentId });
  if (root === undefined) return NOT_REFRESHED;
  if (root.length === 0) return WHOLE_THREAD;
  const page = await fetchThread(toConversationRef(listed), root);
  if (!isChatContainerActive(store, accountId, channelId)) return NOT_REFRESHED;
  const changed = storeChatThread(store, driver, { listed, page });
  if (changed) store.bumpRevision();
  return { changed, completeFromMs: page.completeFromMs };
}

/** Downloads the replies of the thread the person just opened. */
export async function refreshOpenedThread(
  store: StoreDb,
  containerId: string,
  parentId: string,
): Promise<ChatRefresh> {
  const conversation = findUsableConversation(containerId, store);
  if (conversation === undefined) awaitChatConversation(containerId);
  if (conversation === undefined || parentId.startsWith("msg-local-")) return NOT_REFRESHED;
  const { fetchThread } = conversation.driver;
  if (fetchThread === undefined) return refreshOpenedChat(store, containerId);
  return downloadThread(store, conversation, { channelId: containerId, parentId }, fetchThread);
}

/** Threads that are made of quotes cannot be asked for: they come with their conversation. */
function findOldThreadFetch({ driver, listed }: ReachableChatConversation) {
  return hasQuotedThreads(listed.container) ? undefined : driver.fetchOldThread;
}

/**
 * Downloads a conversation or one of its threads again without anybody looking at it. What is left
 * out reaches to the end when its provider refused.
 */
export async function readChatAgain(
  store: StoreDb,
  containerId: string,
  parentId: string | undefined,
): Promise<ChatRefresh> {
  const conversation = findUsableConversation(containerId, store);
  if (conversation === undefined) return NOT_REFRESHED;
  const { driver, listed } = conversation;
  const fetchThread = driver.fetchThread ?? findOldThreadFetch(conversation);
  if (parentId !== undefined && fetchThread !== undefined) {
    return downloadThread(store, conversation, { channelId: containerId, parentId }, fetchThread);
  }
  const refresh = await syncChatConversation(store, driver, listed);
  if (refresh.changed) store.bumpRevision();
  return refresh;
}

/** Downloads earlier messages of a conversation back to a moment, or as far as that goes at once. */
async function downloadBackTo(
  store: StoreDb,
  containerId: string,
  startMs: number,
): Promise<ChatRefresh> {
  let changed = false;
  for (let page = 0; ; page += 1) {
    const meta = readChatContainerMeta(store, containerId);
    if (isCompleteSince(meta, startMs)) return { changed, completeFromMs: 0 };
    if (page === MAX_PAGES_PER_THREAD) {
      return { changed, completeFromMs: meta.completeFromMs ?? Infinity };
    }
    changed = (await loadOlderChatMessages(store, containerId)) || changed;
  }
}

/**
 * Downloads a thread from its first message when that is older than what is stored of its
 * conversation. Reaches less far back than the start when the provider does not return it.
 */
export async function refreshThreadStart(
  store: StoreDb,
  containerId: string,
  parentId: string,
): Promise<ChatRefresh> {
  const conversation = findUsableConversation(containerId, store);
  if (conversation === undefined) return NOT_REFRESHED;
  const start = sqlGet<{ readonly created_at: number }>(
    store.db,
    `SELECT created_at FROM items WHERE id = ?`,
    parentId,
  );
  const fetchOldThread = findOldThreadFetch(conversation);
  const { completeFromMs = Infinity } = readChatContainerMeta(store, containerId);
  const isStartStored = start !== undefined && start.created_at >= completeFromMs;
  if (isStartStored) return WHOLE_THREAD;
  if (start !== undefined && hasQuotedThreads(conversation.listed.container)) {
    return downloadBackTo(store, containerId, start.created_at);
  }
  if (fetchOldThread === undefined) return WHOLE_THREAD;
  return downloadThread(store, conversation, { channelId: containerId, parentId }, fetchOldThread);
}

/** Has a thread that failed to load asked for again once its account answers, unless refused. */
export function retryOpenedThreadLater(containerId: string, err: unknown): boolean {
  const conversation = findReachableChatConversation(containerId);
  if (conversation === undefined) return false;
  if (noteChatProblem(conversation.driver.accountId, err) === "refused") return false;
  awaitChatConversation(containerId);
  return true;
}

/** What keeps a conversation from being listed since Airdust started. */
function findListingProblem(store: StoreDb, containerId: string): ChatProblemKind {
  const account = sqlGet<{ readonly id: string; readonly freshness: AdapterFreshness }>(
    store.db,
    `SELECT a.id, a.freshness FROM containers c JOIN accounts a ON a.id = c.account_id WHERE c.id = ?`,
    containerId,
  );
  if (account === undefined) return "unreachable";
  if (account.freshness === "reconnect_required") return "signed_out";
  if (account.freshness === "permission_required") return "denied";
  return isChatAccountPaused(account.id) ? "rate_limited" : "unreachable";
}

/** Downloads messages from before the oldest one shown, and returns whether anything changed. */
export async function loadOlderChatMessages(store: StoreDb, containerId: string): Promise<boolean> {
  const conversation = findReachableChatConversation(containerId);
  if (areChatRequestsPaused(containerId)) throw new KnownFailure(WHY_NOT_EARLIER.unreachable);
  if (conversation === undefined) {
    throw new KnownFailure(WHY_NOT_EARLIER[findListingProblem(store, containerId)]);
  }
  const { driver, listed } = conversation;
  if (isChatAccountPaused(driver.accountId)) throw new KnownFailure(WHY_NOT_EARLIER.rate_limited);
  if (!isChatContainerActive(store, driver.accountId, containerId)) return false;
  const fromMs = readChatContainerMeta(store, containerId).completeFromMs;
  if (fromMs === undefined) return (await refreshOpenedChat(store, containerId)).changed;
  if (fromMs === 0) return false;
  const before = { ms: fromMs };
  const page = await driver
    .fetchOlderMessages(toConversationRef(listed), before)
    .catch((err: unknown) => {
      noteChatProblem(driver.accountId, err);
      throw err;
    });
  if (!isChatContainerActive(store, driver.accountId, containerId)) return false;
  const changed = storeChatPage(store, driver, { listed, page, olderThanMs: fromMs });
  if (changed) store.bumpRevision();
  return changed;
}

/** The same for somebody who asks for them, who hears what is in the way. */
export async function askForOlderMessages(store: StoreDb, containerId: string): Promise<boolean> {
  return loadOlderChatMessages(store, containerId).catch((err: unknown) => {
    if (err instanceof KnownFailure || !isExplained(err)) throw err;
    const problem = classifyChatProblem(err);
    const isOnlyRefused = problem === "signed_out" && !isSignInGone(err);
    throw new KnownFailure(WHY_NOT_EARLIER[isOnlyRefused ? "refused" : problem], { cause: err });
  });
}

/** A thread, and the newest reply in it when it was marked read here. */
export interface ReadThread {
  readonly parentId: string;
  readonly newest: ChatPosition;
}

/** What marking a conversation read changed. */
interface ChatReadHere {
  readonly isChanged: boolean;
  /** The newest threads that were asked for and had something unread for the person. */
  readonly threads: ReadonlyArray<ReadThread>;
}

function readUnreadThreads(store: StoreDb, containerId: string): ReadonlyArray<ReadThread> {
  const parentIds = listUnreadThreads(store, containerId).slice(0, MAX_THREADS_MARKED);
  return parentIds.flatMap((parentId) => {
    const newest = readNewestReply(store, parentId);
    return newest === undefined ? [] : [{ parentId, newest }];
  });
}

/** Remembers which messages are missing when a conversation is read past them. */
function noteSkippedMessages(store: StoreDb, containerId: string, newestMs: number): void {
  const meta = readChatContainerMeta(store, containerId);
  const { completeFromMs = newestMs, skippedFromMs = Infinity, skippedToMs = 0 } = meta;
  const readUpToMs = chatReadUpToMs(meta) ?? 0;
  if (isCompleteSince(meta, readUpToMs)) return;
  updateChatContainerMeta(store, containerId, {
    skippedFromMs: Math.min(readUpToMs, skippedFromMs),
    skippedToMs: Math.max(completeFromMs, skippedToMs),
  });
}

interface ChatReadOptions {
  /** The newest message there was when it was read. */
  readonly newest: ChatPosition;
  /** When the oldest message was written that a window shows of it. */
  readonly shownFromMs: number;
  readonly nowMs: number;
  readonly includeThreads: boolean;
}

/**
 * Marks a conversation read here. A reply that only its thread shows stays unread, unless the
 * threads are included. Threads made of quotes are not: each is unread until it was open.
 */
export function markChatRead(
  store: StoreDb,
  containerId: string,
  { newest, shownFromMs, nowMs, ...options }: ChatReadOptions,
): ChatReadHere {
  const includeThreads = options.includeThreads && !isThreadedByQuotes(store.db, containerId);
  const threads = includeThreads ? readUnreadThreads(store, containerId) : [];
  noteSkippedMessages(store, containerId, newest.ms);
  updateChatContainerMeta(store, containerId, { localLookedAtMs: nowMs });
  const { localReadMs = 0, keptUnreadAtMs } = readChatContainerMeta(store, containerId);
  if (newest.ms > localReadMs || keptUnreadAtMs !== undefined) {
    const readMs = Math.max(newest.ms, localReadMs);
    updateChatContainerMeta(store, containerId, { localReadMs: readMs, keptUnreadAtMs: undefined });
  }
  const repliesChanged = includeThreads
    ? markAllRepliesRead(store, containerId)
    : markShownRepliesRead(store, containerId, { fromMs: shownFromMs, upToMs: newest.ms });
  const isReactionRead = markInboxReactionRead(store, containerId, shownFromMs);
  const isUnreadChanged = refreshChatUnread(store, containerId, false);
  const isChanged = isUnreadChanged || repliesChanged || isReactionRead;
  if (isChanged) store.bumpRevision();
  return { isChanged, threads };
}
