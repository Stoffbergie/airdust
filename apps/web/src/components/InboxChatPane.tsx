import type { RefObject } from "react";

import { describeUnlistedChat, findChatHeading } from "../lib/chatHeading.ts";
import type { OpenConversation } from "../lib/useOpenChat.ts";
import type { OpenedMention } from "../lib/useOpenInboxThread.ts";
import type { ChatChannel, DirectMessageThread, InboxItem } from "../lib/workspaceTypes.ts";
import { type ChatTriage, ChatTriageButtons } from "./ChatTriageButtons.tsx";
import { type ConversationActions, ConversationPane } from "./ConversationPane.tsx";

interface InboxChatPaneProps {
  readonly item: InboxItem;
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly directMessages: ReadonlyArray<DirectMessageThread>;
  readonly conversation: OpenConversation;
  readonly conversationActions: ConversationActions;
  readonly openedMention: OpenedMention;
  readonly triage: ChatTriage;
  readonly messageBoxRef: RefObject<HTMLDivElement | null>;
  readonly clickCount: number;
  readonly onShowNewerMention: () => void;
  readonly onOpenChat: (chatId: string) => void;
}

/** The conversation of an Inbox row. A mention in a thread has that thread open beside it. */
export function InboxChatPane(props: InboxChatPaneProps) {
  const { item, conversation, openedMention } = props;
  const heading = findChatHeading(props, conversation.channelId) ?? describeUnlistedChat(item);
  return (
    <ConversationPane
      {...props.conversationActions}
      conversation={conversation}
      heading={heading}
      hasConversations
      triage={<ChatTriageButtons item={item} triage={props.triage} />}
      notice={
        openedMention.isNewerElsewhere && (
          <button
            type="button"
            onClick={props.onShowNewerMention}
            className="airdust-press mx-auto mb-2 flex max-w-[668px] cursor-pointer gap-1.5 rounded-[8px] bg-soft px-3 py-1.5 text-[12.5px] text-ink hover:bg-soft-strong"
          >
            <span className="shrink-0 font-medium">New from {item.sender}</span>
            <span className="truncate text-ink-secondary">{item.snippet}</span>
          </button>
        )
      }
      messageBoxRef={props.messageBoxRef}
      clickCount={props.clickCount}
      onOpenChat={props.onOpenChat}
    />
  );
}
