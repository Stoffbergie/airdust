import type { AvatarTint } from "@airdust/contracts";

import { type ChatNotifyChoice, comesToInbox } from "../store/chatNotify.ts";
import { sqlAll } from "../store/queryRows.ts";
import { IS_THREAD_REPLY_SQL, IS_UNREAD_REPLY_SQL } from "../store/shownInChannel.ts";
import type { StoreDb } from "../store/StoreDb.ts";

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

/**
 * Leaves out what is done with, for a conversation without an inbox row. A reply in a thread is
 * once it was read there, everything else up to the moment its last row was done.
 */
export function dropDoneMessages(
  store: StoreDb,
  candidates: ReadonlyArray<ChatInboxCandidate>,
  doneMs: number,
): ReadonlyArray<ChatInboxCandidate> {
  const replies = sqlAll<{ readonly id: string; readonly is_unread: number }>(
    store.db,
    `SELECT i.id, ${IS_UNREAD_REPLY_SQL} AS is_unread
     FROM items i JOIN containers c ON c.id = i.container_id
     WHERE i.id IN (SELECT value FROM json_each(?)) AND ${IS_THREAD_REPLY_SQL}`,
    JSON.stringify(candidates.map(({ itemId }) => itemId)),
  );
  const isUnreadReply = new Map(replies.map((reply) => [reply.id, reply.is_unread === 1]));
  return candidates.filter(
    ({ itemId, createdAtMs }) => isUnreadReply.get(itemId) ?? createdAtMs > doneMs,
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
