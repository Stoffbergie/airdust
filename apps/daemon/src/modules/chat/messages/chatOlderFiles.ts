import type { StoreDb } from "../../../store/StoreDb.ts";
import { readChatContainerMeta } from "../list/chatContainerMeta.ts";
import {
  awaitChatConversation,
  type ReachableChatConversation,
} from "../list/chatOpenedConversations.ts";
import { findUsableConversation, toConversationRef } from "../reading/chatReading.ts";
import { isChatContainerActive } from "../store/list/chatContainerStore.ts";
import {
  findUnplacedFile,
  noteFilesLookedFor,
  noteThreadFilesLookedFor,
} from "../store/messages/chatFiles.ts";
import { findChatThreadRoot } from "../store/messages/chatThreadRoot.ts";
import { storeChatPage, storeChatThread } from "../sync/chatConversationSync.ts";
import type { ChatMessagePage, ChatTimeStretch } from "../sync/chatDriver.ts";
import { isChatAccountPaused, noteChatProblem } from "../sync/chatReach.ts";

function isStoredBackTo(store: StoreDb, containerId: string, ms: number): boolean {
  const { completeFromMs } = readChatContainerMeta(store, containerId);
  return completeFromMs !== undefined && ms >= completeFromMs;
}

/** The times a file can be called gone in, when it did not come along with this page. */
function listCheckedTimes({
  checkedTimes,
  completeFromMs,
}: ChatMessagePage): ReadonlyArray<ChatTimeStretch> {
  const fromMs = completeFromMs === 0 ? 0 : completeFromMs + 1;
  return checkedTimes ?? [{ fromMs, beforeMs: Infinity }];
}

/** How the search for an old file went. */
interface OlderFilesSearch {
  /** False while the message it is in still has to be downloaded, so it is worth asking again. */
  readonly isReached: boolean;
  readonly hasRead: boolean;
}

const NOTHING_TO_READ: OlderFilesSearch = { isReached: true, hasRead: false };
const NOT_REACHED: OlderFilesSearch = { isReached: false, hasRead: false };

/** Downloads the thread of a reply, for a provider that leaves replies out of the conversation. */
async function readFilesOfThread(
  store: StoreDb,
  { driver, listed }: ReachableChatConversation,
  file: { readonly containerId: string; readonly threadId: string; readonly sentMs: number },
): Promise<OlderFilesSearch> {
  const { accountId } = driver;
  const { containerId, threadId, sentMs } = file;
  if (!isChatContainerActive(store, accountId, containerId)) return NOTHING_TO_READ;
  const root = findChatThreadRoot(store, { channelId: containerId, accountId, parentId: threadId });
  if (!root) return NOTHING_TO_READ;
  const page = await driver.fetchThread?.(toConversationRef(listed), root, sentMs);
  if (page === undefined || !isChatContainerActive(store, accountId, containerId)) {
    return NOTHING_TO_READ;
  }
  storeChatThread(store, driver, { listed, page });
  const times = listCheckedTimes(page);
  for (const time of times) noteThreadFilesLookedFor(store.db, threadId, time);
  const isReached = times.some(({ fromMs, beforeMs }) => fromMs <= sentMs && sentMs < beforeMs);
  return { isReached, hasRead: true };
}

/** Downloads the messages up to this moment, unless messages after it are missing here. */
async function readFilesOfPage(
  store: StoreDb,
  { driver, listed }: ReachableChatConversation,
  { containerId, sentMs }: { readonly containerId: string; readonly sentMs: number },
): Promise<OlderFilesSearch> {
  if (!isChatContainerActive(store, driver.accountId, containerId)) return NOTHING_TO_READ;
  if (!isStoredBackTo(store, containerId, sentMs)) return NOT_REACHED;
  const olderThanMs = sentMs + 1;
  const page = await driver.fetchOlderMessages(toConversationRef(listed), { ms: olderThanMs });
  if (!isChatContainerActive(store, driver.accountId, containerId)) return NOTHING_TO_READ;
  storeChatPage(store, driver, { listed, page, olderThanMs });
  if (!isStoredBackTo(store, containerId, sentMs)) return NOT_REACHED;
  const hasReplies = driver.fetchThread === undefined;
  for (const { fromMs, beforeMs } of listCheckedTimes(page)) {
    const time = { fromMs, beforeMs: Math.min(beforeMs, olderThanMs), hasReplies };
    noteFilesLookedFor(store.db, containerId, time);
  }
  const isReached = page.completeFromMs <= sentMs || page.messages.length === 0;
  return { isReached, hasRead: true };
}

/** The last search for the place of a file in each conversation. */
const lastSearches = new Map<string, Promise<void>>();

/**
 * Looks up where the files of a message are. A conversation does so one after the other, as one
 * answer often has those of many messages, which then need no search of their own.
 */
export function findOlderFiles(
  store: StoreDb,
  message: { readonly containerId: string; readonly messageId: string },
  isStillWanted: () => boolean,
): Promise<void> {
  const { containerId, messageId } = message;
  const searchNow = async () => {
    if (isStillWanted()) await readOlderFiles(store, containerId, messageId);
  };
  const search = (lastSearches.get(containerId) ?? Promise.resolve()).then(searchNow, searchNow);
  lastSearches.set(containerId, search);
  return search.finally(() => {
    if (lastSearches.get(containerId) === search) lastSearches.delete(containerId);
  });
}

/**
 * Downloads the messages around one that was stored before Airdust kept where files are, so they
 * can be shown. What is still without a place after that is no longer there, and not asked for
 * again. A conversation that cannot be read yet, or has to be left alone for now, is waited for.
 */
export async function readOlderFiles(
  store: StoreDb,
  containerId: string,
  messageId: string,
): Promise<OlderFilesSearch> {
  const file = findUnplacedFile(store.db, containerId, messageId);
  if (file === undefined) return NOTHING_TO_READ;
  const conversation = findUsableConversation(containerId, store);
  if (conversation === undefined) {
    awaitChatConversation(containerId);
    return NOT_REACHED;
  }
  const { driver } = conversation;
  const { sentMs, threadId } = file;
  const isApart = threadId !== undefined && driver.fetchThread !== undefined;
  try {
    const search = isApart
      ? await readFilesOfThread(store, conversation, { containerId, threadId, sentMs })
      : await readFilesOfPage(store, conversation, { containerId, sentMs });
    if (search.hasRead) store.bumpRevision();
    return search;
  } catch (err) {
    noteChatProblem(driver.accountId, err);
    if (!isChatAccountPaused(driver.accountId)) return NOTHING_TO_READ;
    awaitChatConversation(containerId);
    return NOT_REACHED;
  }
}
