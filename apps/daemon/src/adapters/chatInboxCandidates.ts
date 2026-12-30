import type { AvatarTint } from "@airdust/contracts";

import {
  type ChatNotifyChoice,
  comesToInbox,
  type DefaultNotifyRule,
} from "../store/chatNotify.ts";
import { isGroupChat } from "../store/groupChat.ts";
import { sqlAll } from "../store/queryRows.ts";
import { IS_THREAD_REPLY_SQL, IS_UNREAD_REPLY_SQL, READ_FLAG } from "../store/shownInChannel.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { type ChatContainerMeta, isChatInboxKeptUnread } from "./chatContainerMeta.ts";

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

/** The inbox row of a conversation, before a sync moves it on. */
export interface ChatInboxRow {
  readonly target_id: string;
  readonly arrived_at: number;
  readonly unread: number;
  readonly state: string;
}

/**
 * SQL that is true for a message `i` in conversation `c` that was not read by itself or in the
 * inbox, nor put away there. Reading an inbox row covers a whole direct message or group, while a
 * channel has to be settled. How far the conversation itself was read is not part of it.
 */
export const IS_NOT_DONE_SQL = `IIF(${IS_THREAD_REPLY_SQL}, ${IS_UNREAD_REPLY_SQL},
  (i.flags_mask & ${String(READ_FLAG)}) = 0 AND i.created_at > IFNULL(
    c.meta_json ->> IIF(c.kind = 'dm', '$.inboxReadMs', '$.inboxPutAwayMs'), 0))`;

/** The same for a chat with one person, where a message that was read may open an inbox row too. */
const IS_NEW_IN_DIRECT_CHAT_SQL = `IIF(${IS_THREAD_REPLY_SQL}, ${IS_UNREAD_REPLY_SQL},
  i.created_at > IFNULL(c.meta_json ->> '$.inboxDoneMs', 0))`;

/**
 * Leaves out what may not come into the inbox any more. In a group or channel something that was
 * read only takes the place of an open row that was read too, or that the person marked unread,
 * because that mark moves on with it. A chat with one person always shows its newest message.
 */
export function dropDoneMessages(
  store: StoreDb,
  conversation: {
    readonly containerId: string;
    readonly containerKind: "channel" | "dm";
    readonly candidates: ReadonlyArray<ChatInboxCandidate>;
  },
  { row, meta }: { readonly row: ChatInboxRow | undefined; readonly meta: ChatContainerMeta },
): ReadonlyArray<ChatInboxCandidate> {
  const { containerId, containerKind, candidates } = conversation;
  const isDirectChat = containerKind === "dm" && !isGroupChat(store.db, containerId);
  if (isDirectChat && row !== undefined) return candidates;
  const kept = sqlAll<{ readonly id: string }>(
    store.db,
    `SELECT i.id FROM items i JOIN containers c ON c.id = i.container_id
     WHERE i.id IN (SELECT value FROM json_each(?))
       AND ${isDirectChat ? IS_NEW_IN_DIRECT_CHAT_SQL : IS_NOT_DONE_SQL}`,
    JSON.stringify(candidates.map(({ itemId }) => itemId)),
  );
  const keptIds = new Set(kept.map(({ id }) => id));
  if (isDirectChat) return candidates.filter(({ itemId }) => keptIds.has(itemId));
  const takesRead = row?.state === "open" && (row.unread === 0 || isChatInboxKeptUnread(meta));
  return candidates
    .map((cand) => ({ ...cand, isUnread: cand.isUnread && keptIds.has(cand.itemId) }))
    .filter(({ isUnread }) => isUnread || takesRead);
}

/** Picks the latest message the person wants to see in the inbox. */
export function pickInboxMessage(
  candidates: ReadonlyArray<ChatInboxCandidate>,
  start: {
    readonly connectedAtMs: number;
    readonly bringUnread: boolean;
    readonly notify: ChatNotifyChoice | undefined;
    readonly defaultRule: DefaultNotifyRule;
  },
): ChatInboxCandidate | undefined {
  let latest: ChatInboxCandidate | undefined;
  for (const cand of candidates) {
    if (cand.isSelf || !comesToInbox(cand, start.notify, start.defaultRule)) continue;
    const isBacklog = cand.createdAtMs <= start.connectedAtMs;
    if (isBacklog && !(start.bringUnread && cand.isUnread)) continue;
    if (latest === undefined || cand.createdAtMs > latest.createdAtMs) latest = cand;
  }
  return latest;
}
