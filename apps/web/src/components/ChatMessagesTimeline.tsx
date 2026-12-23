import { MessageSquare } from "lucide-react";

import { CHAT_COLUMN, CHAT_TEXT_EDGE } from "../lib/chatColumn.ts";
import type { ChatEntry, FocusedChatMessage } from "../lib/workspaceTypes.ts";
import { type ChatMessageActions, ChatMessageList } from "./ChatMessageList.tsx";
import { ChatScrollArea } from "./ChatScrollArea.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { EmptyState } from "./ui/empty-state.tsx";

interface ChatMessagesTimelineProps {
  readonly channelId: string;
  /** False until the conversation was read from the store once. */
  readonly isLoaded: boolean;
  readonly isCovered: boolean;
  readonly messages: ReadonlyArray<ChatEntry>;
  readonly hasConversations: boolean;
  readonly hasOlderMessages: boolean;
  readonly onLoadOlder: () => Promise<void>;
  readonly focusedMessage: FocusedChatMessage | null;
  readonly actions: ChatMessageActions;
  readonly onOpenSources?: (() => void) | undefined;
}

function TimelineNote({ text }: { readonly text: string }) {
  return (
    <div className="flex-1">
      <div className={`pt-6 ${CHAT_COLUMN}`}>
        <p className={`text-[14px] text-ink-muted ${CHAT_TEXT_EDGE}`}>{text}</p>
      </div>
    </div>
  );
}

function NotConnected({ onOpenSources }: Pick<ChatMessagesTimelineProps, "onOpenSources">) {
  return (
    <div className="flex flex-1 items-center justify-center">
      <EmptyState
        icon={<MessageSquare size={20} strokeWidth={1.75} />}
        title="No chat channels connected"
        description="Connect Microsoft Teams or Slack to read and reply to channels here."
        actions={
          onOpenSources !== undefined ? (
            <ActionButton tone="primary" size="md" onClick={onOpenSources}>
              Connect Teams or Slack
            </ActionButton>
          ) : undefined
        }
      />
    </div>
  );
}

/** The messages of the picked conversation, or why there are none. */
export function ChatMessagesTimeline(props: ChatMessagesTimelineProps) {
  if (props.channelId.length === 0) {
    return props.hasConversations ? (
      <TimelineNote text="Pick a conversation." />
    ) : (
      <NotConnected onOpenSources={props.onOpenSources} />
    );
  }
  if (!props.isLoaded) return <div className="flex-1" />;
  if (props.messages.length === 0) return <TimelineNote text="No messages yet." />;
  return (
    <ChatScrollArea
      key={props.channelId}
      channelId={props.channelId}
      isCovered={props.isCovered}
      messages={props.messages}
      hasOlderMessages={props.hasOlderMessages}
      onLoadOlder={props.onLoadOlder}
      openedMessage={props.focusedMessage}
    >
      <ChatMessageList
        messages={props.messages}
        focusedMessageId={props.focusedMessage?.messageId}
        actions={props.actions}
      />
    </ChatScrollArea>
  );
}
