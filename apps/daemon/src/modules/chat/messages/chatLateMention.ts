import type { AvatarTint, ChatSourceId } from "@airdust/contracts";

import { sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import {
  projectChatConversationToInbox,
  readConnectedAtMs,
} from "../../inbox/chatInboxProjection.ts";
import { chatReadUpToMs, readChatContainerMeta } from "../list/chatContainerMeta.ts";
import { COMES_WITH_POSTS_SQL } from "../store/list/chatNotify.ts";
import { IS_THREAD_REPLY_SQL, MENTION_FLAG, READ_FLAG } from "../store/list/shownInChannel.ts";

interface MentionRow {
  readonly itemId: string;
  readonly source: ChatSourceId;
  readonly accountId: string;
  readonly accountLabel: string;
  readonly containerId: string;
  readonly containerKind: "channel" | "dm";
  readonly containerName: string;
  readonly threadId: string;
  readonly senderName: string;
  readonly senderInitials: string;
  readonly senderTint: AvatarTint;
  readonly createdAtMs: number;
  readonly bodyText: string;
  readonly isInThread: 0 | 1;
  readonly isMention: 0 | 1;
}

/**
 * Brings a stored message into the inbox once it turns out to mention the person, or to be a post
 * of somebody and not of an app or a reply in a thread of theirs, unless they have read it. Other
 * messages are left alone.
 */
export function projectLateMention(store: StoreDb, itemId: string): void {
  const row = sqlGet<MentionRow>(
    store.db,
    `SELECT i.id AS itemId, i.source, i.account_id AS accountId, c.workspace_name AS accountLabel,
       c.id AS containerId, c.kind AS containerKind, c.name AS containerName,
       i.thread_id AS threadId, i.sender_name AS senderName, i.sender_initials AS senderInitials,
       i.sender_tint AS senderTint, i.created_at AS createdAtMs, i.snippet AS bodyText,
       ${IS_THREAD_REPLY_SQL} AS isInThread,
       (i.flags_mask & ${String(MENTION_FLAG)}) != 0 AS isMention
     FROM items i JOIN containers c ON c.id = i.container_id
     WHERE i.id = ?
       AND ((i.flags_mask & ${String(MENTION_FLAG)}) != 0 OR (c.kind = 'channel' AND ${COMES_WITH_POSTS_SQL}))
       AND (i.flags_mask & ${String(READ_FLAG | 8)}) = 0`,
    itemId,
  );
  if (row === undefined) return;
  const { source, accountId, accountLabel, containerId, containerKind, containerName } = row;
  const readUpToMs = row.isInThread
    ? readConnectedAtMs(store, source)
    : (chatReadUpToMs(readChatContainerMeta(store, containerId)) ?? 0);
  if (row.createdAtMs <= readUpToMs) return;
  projectChatConversationToInbox(store, {
    source,
    accountId,
    accountLabel,
    containerId,
    containerKind,
    containerName,
    candidates: [
      {
        ...row,
        isMention: row.isMention === 1,
        comesWithPosts: true,
        isSelf: false,
        isUnread: true,
      },
    ],
  });
}
