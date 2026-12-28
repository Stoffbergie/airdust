import { DM_READ_UP_TO_SQL, SETTLED_UP_TO_SQL } from "../store/ChatListQuery.ts";
import { findChatThreadRoot } from "../store/chatThreadRoot.ts";
import { sqlGet } from "../store/queryRows.ts";
import { isThreadedByQuotes } from "../store/quotedThreads.ts";
import { hasQuotedThreads, READ_FLAG } from "../store/shownInChannel.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import {
  type ChatContainerMeta,
  isChatInboxKeptUnread,
  isCompleteSince,
  isCompleteSinceReadMark,
  readChatContainerMeta,
  updateChatContainerMeta,
} from "./chatContainerMeta.ts";
import type { ChatPosition } from "./chatDriver.ts";
import { classifyChatProblem } from "./chatProblem.ts";
import {
  findUsableConversation,
  loadOlderChatMessages,
  readNewestMessage,
  type ReadThread,
  toConversationRef,
} from "./chatReading.ts";

/**
 * Slack brings more with each page than Teams, and allows fewer. WhatsApp is not told what was
 * read.
 */
const MAX_PAGES_BACK = { teams: 20, slack: 5, whatsapp: 0 } as const;

const pagesOnTheWay = new Map<string, Promise<boolean>>();

/**
 * Reads how far the person has seen everything, for a provider that has replies in between the
 * other messages. Past an unread one it would take that as read too.
 */
function readNewestSeen(store: StoreDb, containerId: string): ChatPosition | undefined {
  const row = sqlGet<{ readonly external_id: string; readonly created_at: number }>(
    store.db,
    `SELECT i.external_id, i.created_at FROM items i
     WHERE i.container_id = ?1 AND i.id NOT LIKE 'msg-local-%' AND i.external_id != ''
       AND i.created_at < IFNULL((
         SELECT min(i.created_at) FROM items i JOIN containers c ON c.id = i.container_id
         LEFT JOIN inbox_items n ON n.id = 'chat-inbox:' || c.id
         WHERE c.id = ?1 AND (i.flags_mask & 8) = 0
           AND CASE
             WHEN n.target_id = i.id AND n.state IN ('open', 'snoozed') THEN n.unread
             WHEN i.parent_item_id IS NULL THEN i.created_at > ${DM_READ_UP_TO_SQL}
             ELSE (i.flags_mask & ${String(READ_FLAG)}) = 0 AND i.created_at > ${SETTLED_UP_TO_SQL}
           END), ${String(Number.MAX_SAFE_INTEGER)})
     ORDER BY i.created_at DESC, i.external_id DESC LIMIT 1`,
    containerId,
  );
  return row === undefined ? undefined : { externalId: row.external_id, ms: row.created_at };
}

interface DownloadBackOptions {
  readonly isComplete: (meta: ChatContainerMeta) => boolean;
  /** Called for each page that changed something. */
  readonly onStored: () => void;
}

/**
 * Downloads earlier messages until none are missing, or as many as go with one visit. Two that ask
 * for the same page share it.
 */
async function downloadBack(
  store: StoreDb,
  containerId: string,
  { isComplete, onStored }: DownloadBackOptions,
): Promise<void> {
  const source = findUsableConversation(containerId, store)?.driver.source;
  const maxPages = source === undefined ? 0 : MAX_PAGES_BACK[source];
  for (let count = 0; count < maxPages; count += 1) {
    if (isComplete(readChatContainerMeta(store, containerId))) return;
    const page = pagesOnTheWay.get(containerId) ?? loadOlderChatMessages(store, containerId);
    pagesOnTheWay.set(containerId, page);
    if (await page.finally(() => pagesOnTheWay.delete(containerId))) onStored();
  }
}

/** Downloads what a chat with threads made of quotes was read past, so that its replies show. */
export async function downloadSkippedMessages(
  store: StoreDb,
  containerId: string,
  onStored: () => void,
): Promise<void> {
  if (!isThreadedByQuotes(store.db, containerId)) return;
  const isComplete = (meta: ChatContainerMeta) =>
    isCompleteSince(meta, meta.skippedFromMs ?? Infinity);
  await downloadBack(store, containerId, { isComplete, onStored });
}

interface ReadMarkOptions {
  /** The newest message there was when it was read. */
  readonly newest: ChatPosition;
  /** Called for each earlier page that had to be downloaded first. */
  readonly onStored: () => void;
}

async function sendReadMark(
  store: StoreDb,
  containerId: string,
  { newest: newestWhenRead, onStored }: ReadMarkOptions,
): Promise<void> {
  const conversation = findUsableConversation(containerId, store);
  if (conversation === undefined) return;
  await downloadBack(store, containerId, { isComplete: isCompleteSinceReadMark, onStored });
  if (!isCompleteSinceReadMark(readChatContainerMeta(store, containerId))) return;
  const isThreadedHere = hasQuotedThreads(conversation.listed.container);
  const newest = isThreadedHere ? readNewestSeen(store, containerId) : newestWhenRead;
  if (newest === undefined) return;
  const meta = readChatContainerMeta(store, containerId);
  const { providerReadMs, sentReadMs } = meta;
  if (!isThreadedHere && isChatInboxKeptUnread(meta)) return;
  if (providerReadMs !== undefined && providerReadMs >= newest.ms) return;
  const keptUnreadAtMs = isChatInboxKeptUnread(meta) ? newest.ms : meta.keptUnreadAtMs;
  updateChatContainerMeta(store, containerId, { sentReadMs: newest.ms, keptUnreadAtMs });
  try {
    await conversation.driver.markRead(toConversationRef(conversation.listed), newest);
  } catch (err) {
    const isLatestRequest = readChatContainerMeta(store, containerId).sentReadMs === newest.ms;
    if (isLatestRequest) updateChatContainerMeta(store, containerId, { sentReadMs });
    throw err;
  }
  updateChatContainerMeta(store, containerId, { providerReadMs: newest.ms });
}

/** The newest read mark of each conversation that Teams or Slack has not answered yet. */
const newestReadMarks = new Map<string, Promise<void>>();

/**
 * Marks a conversation read in Teams or Slack too, unless it already is. A row that was marked
 * unread in the Inbox stays so. Two marks go after each other, because the one that is answered
 * last is the one that stays.
 */
export async function markProviderChatRead(
  store: StoreDb,
  containerId: string,
  options: ReadMarkOptions,
): Promise<void> {
  const earlier = newestReadMarks.get(containerId) ?? Promise.resolve();
  const mark = earlier.catch(() => undefined).then(() => sendReadMark(store, containerId, options));
  newestReadMarks.set(containerId, mark);
  try {
    await mark;
  } finally {
    if (newestReadMarks.get(containerId) === mark) newestReadMarks.delete(containerId);
  }
}

/** Moves the read mark of a conversation on, after one of the threads made of its quotes was read. */
export async function markQuotedThreadRead(
  store: StoreDb,
  containerId: string,
  onStored: () => void,
): Promise<void> {
  const listed = findUsableConversation(containerId, store)?.listed;
  if (listed === undefined || !hasQuotedThreads(listed.container)) return;
  const newest = readNewestMessage(store, containerId);
  if (newest === undefined) return;
  await markProviderChatRead(store, containerId, { newest, onStored });
}

function isThreadKeptUnread(store: StoreDb, channelId: string, parentId: string): boolean {
  const row = sqlGet(
    store.db,
    `SELECT 1 FROM inbox_items WHERE id = 'chat-inbox:' || ? AND thread_id = ? AND unread = 1`,
    channelId,
    parentId,
  );
  return row !== undefined && isChatInboxKeptUnread(readChatContainerMeta(store, channelId));
}

/** Marks threads read at the provider too, as far as they were read here, when it keeps track. */
export async function markProviderThreadsRead(
  store: StoreDb,
  channelId: string,
  threads: ReadonlyArray<ReadThread>,
): Promise<void> {
  const conversation = findUsableConversation(channelId, store);
  const markThreadRead = conversation?.driver.markThreadRead;
  if (conversation === undefined || markThreadRead === undefined) return;
  const { accountId } = conversation.driver;
  for (const { parentId, newest } of threads) {
    if (isThreadKeptUnread(store, channelId, parentId)) continue;
    const root = findChatThreadRoot(store, { channelId, accountId, parentId });
    if (root === undefined) continue;
    try {
      await markThreadRead(toConversationRef(conversation.listed), root, newest);
    } catch (err) {
      if (classifyChatProblem(err) !== "refused") throw err;
    }
  }
}
