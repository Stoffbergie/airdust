// @effect-diagnostics globalDate:off
import { sqlAll, sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import {
  type OwedRead,
  readChatContainerMeta,
  updateChatContainerMeta,
} from "../list/chatContainerMeta.ts";
import { findReachableChatConversation } from "../list/chatOpenedConversations.ts";
import { isChatEditRefusal } from "../messages/chatEditRefusal.ts";
import { SELF_FLAG } from "../store/list/shownInChannel.ts";
import { isThreadedByQuotes } from "../store/messages/quotedThreads.ts";
import type { ChatPosition } from "../sync/chatDriver.ts";
import { classifyChatProblem } from "../sync/chatProblem.ts";
import { markProviderChatRead, markProviderThreadRead } from "../sync/chatProviderReading.ts";
import { isChatAccountPaused } from "../sync/chatReach.ts";
import { readNewestMessage, readNewestReply } from "./chatReading.ts";

/** Time to bring a row back before the other devices hear that it was put away. */
const UNDO_MS = 10_000;

/** Accounts that were found to owe nothing, so that a sync without news has nothing to look up. */
const accountsWithoutOwed = new Set<string>();
/** Long enough for a regular pass to send a mark once it is due. */
const SENT_SOON_MS = 30_000;
let mayBeDueSoon = true;

/** How far a conversation was read, or one thread in it. */
interface ReadHere {
  readonly containerId: string;
  /** The id of the conversation for what is not in a thread. */
  readonly threadId: string;
  readonly newest: ChatPosition;
  /** For a mark that was kept, which may be dropped or set anew while it is on its way. */
  readonly isRetry?: boolean;
}

function setOwedRead(
  store: StoreDb,
  { containerId, threadId }: ReadHere,
  owed: OwedRead | undefined,
): void {
  if (owed !== undefined) {
    accountsWithoutOwed.clear();
    mayBeDueSoon = true;
  }
  const { owedReads } = readChatContainerMeta(store, containerId);
  updateChatContainerMeta(store, containerId, { owedReads: { ...owedReads, [threadId]: owed } });
}

/** Keeps a read mark for a later sync or drops it, unless a newer one took its place. */
function finishOwedRead(store: StoreDb, read: ReadHere, isStillOwed: boolean): void {
  const { containerId, threadId, newest, isRetry = false } = read;
  const known = readChatContainerMeta(store, containerId).owedReads?.[threadId];
  if (known === undefined && (isRetry || !isStillOwed)) return;
  if (isRetry && known !== undefined && known.dueAtMs > Date.now()) return;
  if (known !== undefined && known.newest.ms > newest.ms) return;
  setOwedRead(store, read, isStillOwed ? { newest, dueAtMs: 0 } : undefined);
}

/** Every try in WhatsApp works its window, so there is only one. */
function mayWorkLater(containerId: string, err: unknown): boolean {
  if (isChatEditRefusal(err) || classifyChatProblem(err) === "refused") return false;
  return findReachableChatConversation(containerId)?.driver.source !== "whatsapp";
}

/** Tells the provider what was read here. What does not get through goes out with a later sync. */
export async function tellProviderRead(
  store: StoreDb,
  read: ReadHere,
  onStored: () => void,
): Promise<void> {
  const { containerId, threadId, newest } = read;
  try {
    const outcome =
      threadId === containerId
        ? await markProviderChatRead(store, containerId, { newest, onStored })
        : await markProviderThreadRead(store, containerId, { parentId: threadId, newest });
    finishOwedRead(store, read, outcome === "owed");
  } catch (err) {
    finishOwedRead(store, read, mayWorkLater(containerId, err));
    if (!isChatEditRefusal(err)) throw err;
  }
}

/** Whether a read mark goes out in a moment, or did not get through and has to be sent again. */
export function isReadMarkDueSoon(store: StoreDb): boolean {
  if (!mayBeDueSoon) return false;
  const due = sqlAll<{ readonly id: string }>(
    store.db,
    `SELECT DISTINCT a.id FROM containers c JOIN accounts a ON a.id = c.account_id AND a.enabled = 1
         AND a.freshness IN ('live', 'stale'),
       json_each(c.meta_json, '$.owedReads') owed
     WHERE c.is_included = 1
       AND (owed.value ->> '$.dueAtMs' > ? OR owed.value ->> '$.dueAtMs' = 0)`,
    Date.now() - SENT_SOON_MS,
  );
  mayBeDueSoon = due.length > 0;
  return due.some(({ id }) => !isChatAccountPaused(id));
}

/**
 * Sends the read marks of an account that are due and did not get through before. Each is looked up
 * right before it goes out, because its row can be brought back while an earlier one is on its
 * way.
 */
export async function sendOwedReads(
  store: StoreDb,
  accountId: string,
  onStored: () => void,
): Promise<void> {
  if (accountsWithoutOwed.has(accountId)) return;
  const owing = sqlAll<{ readonly id: string }>(
    store.db,
    `SELECT id FROM containers WHERE account_id = ? AND meta_json ->> '$.owedReads' != '{}'`,
    accountId,
  );
  if (owing.length === 0) accountsWithoutOwed.add(accountId);
  for (const { id: containerId } of owing) {
    const { owedReads = {} } = readChatContainerMeta(store, containerId);
    for (const threadId of Object.keys(owedReads)) {
      const owed = readChatContainerMeta(store, containerId).owedReads?.[threadId];
      if (owed === undefined || owed.dueAtMs > Date.now()) continue;
      const read = { containerId, threadId, newest: owed.newest, isRetry: true };
      await tellProviderRead(store, read, onStored);
    }
  }
}

/**
 * Finds what the inbox row of a chat stands for. Threads made of quotes are read as one. A reaction
 * is on a message of the person, which was never unread.
 */
function findReadOfRow(store: StoreDb, inboxId: string) {
  const row = sqlGet<{
    readonly container_id: string;
    readonly thread_id: string;
    readonly unread: number;
    readonly external_id: string;
    readonly created_at: number;
    readonly flags_mask: number;
  }>(
    store.db,
    `SELECT i.container_id, n.thread_id, n.unread, i.external_id, i.created_at, i.flags_mask
     FROM inbox_items n JOIN items i ON i.id = n.target_id
     WHERE n.id = ? AND n.id = 'chat-inbox:' || i.container_id
       AND i.external_id != '' AND i.id NOT LIKE 'msg-local-%'`,
    inboxId,
  );
  if (row === undefined || (row.flags_mask & SELF_FLAG) !== 0) return undefined;
  const { container_id: containerId } = row;
  return {
    containerId,
    threadId: isThreadedByQuotes(store.db, containerId) ? containerId : row.thread_id,
    newest: { externalId: row.external_id, ms: row.created_at },
    isUnread: row.unread === 1,
  };
}

/** Marks the chat of an inbox row read at its provider as well, up to the message of that row. */
export async function markRowReadAtProvider(
  store: StoreDb,
  inboxId: string,
  onStored: () => void,
): Promise<void> {
  const read = findReadOfRow(store, inboxId);
  if (read !== undefined) await tellProviderRead(store, read, onStored);
}

/** Has the chat of a row that was put away marked read at its provider, once that is final. */
export function oweReadOfPutAwayRow(store: StoreDb, inboxId: string): void {
  const read = findReadOfRow(store, inboxId);
  if (read?.isUnread !== true) return;
  setOwedRead(store, read, { newest: read.newest, dueAtMs: Date.now() + UNDO_MS });
}

/** Leaves a chat as it is at its provider, after its row was brought back or marked unread. */
export function forgetOwedReadOfRow(store: StoreDb, inboxId: string): void {
  const read = findReadOfRow(store, inboxId);
  if (read !== undefined) setOwedRead(store, read, undefined);
}

/** Marks a thread that was opened read at its provider as well. */
export async function markOpenedThreadRead(
  store: StoreDb,
  thread: { readonly containerId: string; readonly parentId: string; readonly hadUnread: boolean },
  onStored: () => void,
): Promise<void> {
  const { containerId, parentId, hadUnread } = thread;
  const isReadAsOne = isThreadedByQuotes(store.db, containerId);
  if (!isReadAsOne && !hadUnread) return;
  const newest = isReadAsOne
    ? readNewestMessage(store, containerId)
    : readNewestReply(store, parentId);
  if (newest === undefined) return;
  const threadId = isReadAsOne ? containerId : parentId;
  await tellProviderRead(store, { containerId, threadId, newest }, onStored);
}
