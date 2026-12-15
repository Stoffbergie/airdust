import type { Conversation, Message } from "@teamdust/contracts";

import type { PendingMessageStatus } from "../components/MessageRow.tsx";

export interface MessagePaginationState {
  readonly tenantId: string | null;
  readonly conversationId: string | null;
  readonly hasMore: boolean;
  readonly nextBefore: string | null;
  readonly loadedOlderPages: boolean;
}

export const EMPTY_MESSAGE_PAGINATION: MessagePaginationState = {
  tenantId: null,
  conversationId: null,
  hasMore: false,
  nextBefore: null,
  loadedOlderPages: false,
};

/** Computes the next pagination state after applying a freshly fetched first page of messages. */
export function resolveFirstPagePagination(
  current: MessagePaginationState,
  incoming: {
    readonly tenantId: string;
    readonly conversationId: string;
    readonly hasMore: boolean;
    readonly nextBefore: string | null;
  },
  preserveOlder: boolean,
): MessagePaginationState {
  const sameConversation =
    current.tenantId === incoming.tenantId && current.conversationId === incoming.conversationId;
  if (preserveOlder && sameConversation && current.loadedOlderPages) {
    return current;
  }
  return {
    tenantId: incoming.tenantId,
    conversationId: incoming.conversationId,
    hasMore: incoming.hasMore,
    nextBefore: incoming.nextBefore,
    loadedOlderPages: false,
  };
}

/**
 * Removes sending or uncertain pending overlays whose clientMessageId appears in confirmed
 * messages.
 */
export function pruneConfirmedPendingMessages<
  T extends { readonly clientMessageId: string; readonly status: PendingMessageStatus },
>(
  pending: ReadonlyArray<T>,
  confirmedMessages: ReadonlyArray<Pick<Message, "clientMessageId">>,
): ReadonlyArray<T> {
  if (pending.length === 0 || confirmedMessages.length === 0) return pending;
  const confirmedIds = new Set<string>();
  for (const message of confirmedMessages) {
    if (message.clientMessageId !== undefined && message.clientMessageId !== null) {
      confirmedIds.add(message.clientMessageId);
    }
  }
  if (confirmedIds.size === 0) return pending;
  let changed = false;
  const remaining: Array<T> = [];
  for (const item of pending) {
    if (item.status !== "failed" && confirmedIds.has(item.clientMessageId)) {
      changed = true;
      continue;
    }
    remaining.push(item);
  }
  return changed ? remaining : pending;
}

/**
 * Patches specific fields on a single conversation without overwriting unrelated concurrent
 * updates.
 */
export function patchConversation(
  conversations: ReadonlyArray<Conversation>,
  tenantId: string,
  conversationId: string,
  patch: Partial<Conversation>,
): ReadonlyArray<Conversation> {
  return conversations.map((conversation) =>
    conversation.tenantId === tenantId && conversation.id === conversationId
      ? { ...conversation, ...patch }
      : conversation,
  );
}

/** Updates a conversation preview from a confirmed send only when the message is at least as recent. */
export function applyConfirmedSendPreview(
  conversation: Conversation,
  message: Pick<Message, "plainText" | "createdAt" | "fromDisplayName">,
): Conversation {
  const shouldUpdatePreview =
    conversation.lastMessageAt === null ||
    conversation.lastMessageAt.length === 0 ||
    message.createdAt >= conversation.lastMessageAt;
  return {
    ...conversation,
    ...(shouldUpdatePreview
      ? {
          lastMessageText: message.plainText,
          lastMessageAt: message.createdAt,
          lastMessageFrom: message.fromDisplayName,
        }
      : {}),
    isUnread: false,
    unreadCount: 0,
  };
}
