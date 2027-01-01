import type { ChatSourceId } from "@airdust/contracts";

import { sqlAll } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import type { ChatInboxCandidate } from "../../inbox/chatInboxCandidates.ts";
import {
  projectChatConversationToInbox,
  settleChatBacklog,
} from "../../inbox/chatInboxProjection.ts";
import { chatReadUpToMs, readChatContainerMeta } from "../list/chatContainerMeta.ts";
import { buildChatFileNamesSql } from "../messages/chatFileNames.ts";
import { COMES_WITH_POSTS_SQL } from "../store/list/chatNotify.ts";

interface StoredConversation {
  readonly id: string;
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
): ReadonlyArray<ChatInboxCandidate> {
  const readUpToMs = chatReadUpToMs(readChatContainerMeta(store, conversation.id));
  if (readUpToMs === undefined) return [];
  return sqlAll<StoredMessage>(
    store.db,
    `SELECT i.id, i.parent_item_id, i.sender_name, i.sender_initials, i.sender_tint, i.created_at,
            COALESCE(NULLIF(i.snippet, ''), ${buildChatFileNamesSql("i.id")}, '') AS snippet,
            (i.flags_mask & 16) != 0 AS is_mention, ${COMES_WITH_POSTS_SQL} AS comes_with_posts
     FROM items i WHERE i.container_id = ? AND i.created_at > ? AND (i.flags_mask & 8) = 0`,
    conversation.id,
    readUpToMs,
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
    `SELECT id, account_id, workspace_name, kind, name FROM containers
     WHERE source = ? AND is_included = 1`,
    source,
  );
  store.transaction(() => {
    for (const conversation of conversations) {
      projectChatConversationToInbox(store, {
        source,
        accountId: conversation.account_id,
        accountLabel: conversation.workspace_name,
        containerId: conversation.id,
        containerKind: conversation.kind,
        containerName: conversation.name,
        candidates: listUnreadMessages(store, conversation),
      });
    }
  });
  store.bumpRevision();
}
