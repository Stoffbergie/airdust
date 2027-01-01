import type { AvatarTint } from "@airdust/contracts";

import { sqlAll } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { type ChatContainerMeta, isChatInboxKeptUnread } from "../chat/list/chatContainerMeta.ts";
import {
  type ChatNotifyChoice,
  comesToInbox,
  type DefaultNotifyRule,
  readChosenReach,
} from "../chat/store/list/chatNotify.ts";
import { isGroupChat } from "../chat/store/list/groupChat.ts";
import {
  IS_THREAD_REPLY_SQL,
  IS_UNREAD_REPLY_SQL,
  READ_FLAG,
} from "../chat/store/list/shownInChannel.ts";

/** What the inbox row of a conversation shows. */
export interface ShownInChatRow {
  readonly itemId: string;
  readonly threadId: string;
  readonly senderName: string;
  readonly senderInitials: string;
  readonly senderTint: AvatarTint;
  readonly createdAtMs: number;
  readonly bodyText: string;
  readonly isUnread: boolean;
}

/** A message that may come into the inbox. */
export interface ChatInboxCandidate extends ShownInChatRow {
  readonly isMention: boolean;
  readonly comesWithPosts: boolean;
  readonly isSelf: boolean;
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

/** Says which of these messages are still to come in, by a condition on each. */
function listMatching(
  store: StoreDb,
  candidates: ReadonlyArray<ChatInboxCandidate>,
  conditionSql: string,
): ReadonlySet<string> {
  if (candidates.length === 0) return new Set();
  const rows = sqlAll<{ readonly id: string }>(
    store.db,
    `SELECT i.id FROM items i JOIN containers c ON c.id = i.container_id
     WHERE i.id IN (SELECT value FROM json_each(?)) AND ${conditionSql}`,
    JSON.stringify(candidates.map(({ itemId }) => itemId)),
  );
  return new Set(rows.map(({ id }) => id));
}

/** The moment after which a conversation goes like a chat with one person. */
function readDirectFromMs(
  store: StoreDb,
  containerId: string,
  { notify, providerMuted, everyMessageFromMs = 0 }: ChatContainerMeta,
): number {
  if (!isGroupChat(store.db, containerId)) return -Infinity;
  const reach = readChosenReach(notify, providerMuted === true ? "mentions" : "everything");
  return reach === "everything" ? everyMessageFromMs : Infinity;
}

/**
 * Leaves out what may not come into the inbox any more. In a channel, or a group that only brings
 * mentions, something that was read only takes the place of an open row that was read too, or that
 * the person marked unread, because that mark moves on with it. Any other chat always shows its
 * newest message.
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
  const directFromMs =
    containerKind === "dm" ? readDirectFromMs(store, containerId, meta) : Infinity;
  const direct = candidates.filter(({ createdAtMs }) => createdAtMs > directFromMs);
  const shared = candidates.filter(({ createdAtMs }) => createdAtMs <= directFromMs);
  const newIds = listMatching(store, row === undefined ? direct : [], IS_NEW_IN_DIRECT_CHAT_SQL);
  const keptDirect = direct.filter(({ itemId }) => row !== undefined || newIds.has(itemId));
  const notDoneIds = listMatching(store, shared, IS_NOT_DONE_SQL);
  const takesRead = row?.state === "open" && (row.unread === 0 || isChatInboxKeptUnread(meta));
  const keptShared = shared
    .map((cand) => ({ ...cand, isUnread: cand.isUnread && notDoneIds.has(cand.itemId) }))
    .filter(({ isUnread }) => isUnread || takesRead);
  return [...keptDirect, ...keptShared];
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
