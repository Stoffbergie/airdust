import type { AvatarTint } from "@airdust/contracts";

import { type ChatNotifyChoice, comesToInbox } from "../store/chatNotify.ts";
import { sqlAll, sqlGet } from "../store/queryRows.ts";
import { IS_THREAD_REPLY_SQL, IS_UNREAD_REPLY_SQL } from "../store/shownInChannel.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { isChatInboxKeptUnread, readChatContainerMeta } from "./chatContainerMeta.ts";

/** A message that may come into the inbox. */
export interface ChatInboxCandidate {
  readonly itemId: string;
  readonly threadId: string;
  readonly senderName: string;
  readonly senderInitials: string;
  readonly senderTint: AvatarTint;
  readonly createdAtMs: number;
  readonly bodyText: string;
  readonly isMention: boolean;
  readonly isSelf: boolean;
  readonly isUnread: boolean;
}

function hasUnreadInboxRow(store: StoreDb, containerId: string): boolean {
  const row = sqlGet(
    store.db,
    `SELECT 1 FROM inbox_items
     WHERE id = 'chat-inbox:' || ? AND unread = 1 AND state IN ('open', 'snoozed')`,
    containerId,
  );
  return row !== undefined;
}

/**
 * Leaves out what is done with. A reply in a thread is once it was read there, everything else up
 * to the moment the last inbox row of the conversation was done. While that row is unread, anything
 * read is too, unless the person marked the row unread, because that mark moves on with it.
 */
export function dropDoneMessages(
  store: StoreDb,
  {
    containerId,
    candidates,
  }: { readonly containerId: string; readonly candidates: ReadonlyArray<ChatInboxCandidate> },
): ReadonlyArray<ChatInboxCandidate> {
  const meta = readChatContainerMeta(store, containerId);
  const { inboxDoneMs = 0 } = meta;
  const needsUnread = hasUnreadInboxRow(store, containerId) && !isChatInboxKeptUnread(meta);
  const replies = sqlAll<{ readonly id: string; readonly is_unread: number }>(
    store.db,
    `SELECT i.id, ${IS_UNREAD_REPLY_SQL} AS is_unread
     FROM items i JOIN containers c ON c.id = i.container_id
     WHERE i.id IN (SELECT value FROM json_each(?)) AND ${IS_THREAD_REPLY_SQL}`,
    JSON.stringify(candidates.map(({ itemId }) => itemId)),
  );
  const isUnreadReply = new Map(replies.map((reply) => [reply.id, reply.is_unread === 1]));
  return candidates.filter(
    ({ itemId, createdAtMs, isUnread }) =>
      (isUnread || !needsUnread) && (isUnreadReply.get(itemId) ?? createdAtMs > inboxDoneMs),
  );
}

/** Picks the latest message the person wants to see in the inbox. */
export function pickInboxMessage(
  candidates: ReadonlyArray<ChatInboxCandidate>,
  start: {
    readonly connectedAtMs: number;
    readonly bringUnread: boolean;
    readonly notify: ChatNotifyChoice | undefined;
    readonly defaultReach: "everything" | "mentions";
  },
): ChatInboxCandidate | undefined {
  let latest: ChatInboxCandidate | undefined;
  for (const cand of candidates) {
    if (cand.isSelf || !comesToInbox(cand, start.notify, start.defaultReach)) continue;
    const isBacklog = cand.createdAtMs <= start.connectedAtMs;
    if (isBacklog && !(start.bringUnread && cand.isUnread)) continue;
    if (latest === undefined || cand.createdAtMs > latest.createdAtMs) latest = cand;
  }
  return latest;
}
