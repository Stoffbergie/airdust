import type { RefObject } from "react";

import { describeUnlistedChat, findChatHeading } from "../lib/chatHeading.ts";
import type { OpenConversation } from "../lib/useOpenChat.ts";
import type { ChatChannel, DirectMessageThread, InboxItem } from "../lib/workspaceTypes.ts";
import { type ChatTriage, ChatTriageButtons } from "./ChatTriageButtons.tsx";
import { type ConversationActions, ConversationPane } from "./ConversationPane.tsx";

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
