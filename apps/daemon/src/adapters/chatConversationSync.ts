import type { StoreDb } from "../store/StoreDb.ts";
import { type SyncedChatContainer, upsertChatContainer } from "./chatContainerStore.ts";
import {
  projectChatConversationToInbox,
  refreshContainerReplyCounts,
} from "./chatInboxProjection.ts";
import { chatMessagePreview, type ParsedChatMessage } from "./chatMessage.ts";
import {
  buildChatMessageId,
  type ChatMessageTarget,
  removeChatMessages,
  storeChatMessages,
} from "./chatMessageStore.ts";

function projectToInbox(
  store: StoreDb,
  conv: SyncedChatContainer,
  args: {
    readonly target: ChatMessageTarget;
    readonly accountLabel: string;
    readonly messages: ReadonlyArray<ParsedChatMessage>;
    readonly isSelf: (senderSubjectId: string) => boolean;
  },
): void {
  projectChatConversationToInbox(store, {
    source: conv.source,
    accountId: conv.accountId,
    accountLabel: args.accountLabel,
    containerId: args.target.containerId,
    containerKind: conv.kind,
    containerName: conv.name,
    candidates: args.messages.map((message) => ({
      itemId: buildChatMessageId(args.target, message.externalId),
      threadId:
        message.parentExternalId !== undefined
          ? buildChatMessageId(args.target, message.parentExternalId)
          : args.target.containerId,
      senderName: message.senderName,
      senderInitials: message.senderInitials,
      senderTint: message.senderTint,
      createdAtMs: message.createdAtMs,
      bodyText: chatMessagePreview(message),
      isMention: message.isMention,
      isSelf: args.isSelf(message.senderSubjectId),
    })),
  });
}

/** Stores one conversation with the messages just fetched for it, in a single transaction. */
export function storeChatConversation(
  store: StoreDb,
  conv: SyncedChatContainer,
  page: {
    readonly accountLabel: string;
    readonly messages: ReadonlyArray<ParsedChatMessage>;
    readonly findDeleted: (target: ChatMessageTarget) => ReadonlyArray<string>;
    readonly isSelf: (senderSubjectId: string) => boolean;
  },
): void {
  store.transaction(() => {
    const target: ChatMessageTarget = {
      source: conv.source,
      accountId: conv.accountId,
      containerId: upsertChatContainer(store, conv),
      containerExternalId: conv.externalId,
      containerName: conv.name,
    };
    removeChatMessages(store, target, page.findDeleted(target));
    storeChatMessages(store, target, page.messages);
    refreshContainerReplyCounts(store, target.containerId);
    projectToInbox(store, conv, { ...page, target });
  });
}
