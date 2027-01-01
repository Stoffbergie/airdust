import type { RefObject } from "react";

import type {
  ChatChannel,
  DirectMessageThread,
  InboxItem,
} from "../../workspace/workspaceTypes.ts";
import {
  type ConversationActions,
  ConversationPane,
} from "../chat/conversation/ConversationPane.tsx";
import type { OpenConversation } from "../chat/conversation/useOpenChat.ts";
import { describeUnlistedChat, findChatHeading } from "../chat/list/chatHeading.ts";
import { type ChatTriage, ChatTriageButtons } from "../chat/list/ChatTriageButtons.tsx";

interface InboxChatPaneProps {
  readonly item: InboxItem;
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly directMessages: ReadonlyArray<DirectMessageThread>;
  readonly conversation: OpenConversation;
  readonly conversationActions: ConversationActions;
  readonly triage: ChatTriage;
  readonly messageBoxRef: RefObject<HTMLDivElement | null>;
  readonly clickCount: number;
  readonly onOpenChat: (chatId: string) => void;
}

/** The conversation of an Inbox row. A mention in a thread has that thread open beside it. */
export function InboxChatPane(props: InboxChatPaneProps) {
  const { item, conversation } = props;
  const heading = findChatHeading(props, conversation.channelId) ?? describeUnlistedChat(item);
  return (
    <ConversationPane
      {...props.conversationActions}
      conversation={conversation}
      heading={heading}
      triage={<ChatTriageButtons item={item} triage={props.triage} />}
      messageBoxRef={props.messageBoxRef}
      clickCount={props.clickCount}
      onOpenChat={props.onOpenChat}
    />
  );
}
