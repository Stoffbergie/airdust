import type { ChatSourceId } from "@airdust/contracts";

import { sqlAll } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { type ChatInboxCandidate, IS_NOT_DONE_SQL } from "../../inbox/chatInboxCandidates.ts";
import {
  projectChatConversationToInbox,
  settleChatBacklog,
} from "../../inbox/chatInboxProjection.ts";
import { chatReadUpToMs, readChatContainerMeta } from "../list/chatContainerMeta.ts";
import { buildChatFileNamesSql } from "../messages/chatFileNames.ts";
import { COMES_WITH_POSTS_SQL } from "../store/list/chatNotify.ts";
import { DELETED_FLAG, SELF_FLAG } from "../store/list/shownInChannel.ts";

/** A conversation as its stored row has it. */
export interface StoredConversation {
  readonly id: string;
  readonly source: ChatSourceId;
  readonly account_id: string;
  readonly workspace_name: string;
  readonly kind: "channel" | "dm";
  readonly name: string;
}

interface StoredMessage {
  readonly id: string;
  readonly parent_item_id: string | null;
  readonly sender_name: string;
  readonly sender_initials: string;
  readonly sender_tint: ChatInboxCandidate["senderTint"];
  readonly created_at: number;
  readonly snippet: string;
  readonly is_mention: number;
  readonly comes_with_posts: number;
}

function listUnreadMessages(
  store: StoreDb,
  conversation: StoredConversation,
  sinceMs: number,
): ReadonlyArray<ChatInboxCandidate> {
  const readUpToMs = chatReadUpToMs(readChatContainerMeta(store, conversation.id));
  if (readUpToMs === undefined) return [];
  return sqlAll<StoredMessage>(
    store.db,
    `SELECT i.id, i.parent_item_id, i.sender_name, i.sender_initials, i.sender_tint, i.created_at,
            COALESCE(NULLIF(i.snippet, ''), ${buildChatFileNamesSql("i.id")}, '') AS snippet,
            (i.flags_mask & 16) != 0 AS is_mention, ${COMES_WITH_POSTS_SQL} AS comes_with_posts
     FROM items i JOIN containers c ON c.id = i.container_id
     WHERE c.id = ? AND i.created_at > ? AND ${IS_NOT_DONE_SQL}
       AND (i.flags_mask & ${String(SELF_FLAG | DELETED_FLAG)}) = 0`,
    conversation.id,
    Math.max(readUpToMs, sinceMs),
  ).map((message) => ({
    itemId: message.id,
    threadId: message.parent_item_id ?? conversation.id,
    senderName: message.sender_name,
    senderInitials: message.sender_initials,
    senderTint: message.sender_tint,
    createdAtMs: message.created_at,
    bodyText: message.snippet,
    isMention: message.is_mention === 1,
    comesWithPosts: message.comes_with_posts === 1,
    isSelf: false,
    isUnread: true,
  }));
}

/** Shows the newest unread message since a moment of a stored conversation, if it comes in. */
export function projectStoredUnread(
  store: StoreDb,
  conversation: StoredConversation,
  sinceMs = 0,
): boolean {
  return projectChatConversationToInbox(store, {
    source: conversation.source,
    accountId: conversation.account_id,
    accountLabel: conversation.workspace_name,
    containerId: conversation.id,
    containerKind: conversation.kind,
    containerName: conversation.name,
    candidates: listUnreadMessages(store, conversation, sinceMs),
  });
}

/** Brings chats that were unread before connecting into the inbox, or takes them out again. */
export function applyChatStartMode(
  store: StoreDb,
  source: ChatSourceId,
  startMode: "zero" | "unread",
): void {
  if (startMode === "zero") {
    settleChatBacklog(store, source);
    return;
  }
  const conversations = sqlAll<StoredConversation>(
    store.db,
    `SELECT id, source, account_id, workspace_name, kind, name FROM containers
     WHERE source = ? AND is_included = 1`,
    source,
  );
  store.transaction(() => {
    for (const conversation of conversations) projectStoredUnread(store, conversation);
  });
  store.bumpRevision();
}
