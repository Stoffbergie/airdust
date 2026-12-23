import { MessageSquare } from "lucide-react";

import type { ChatEntry, FocusedChatMessage } from "../lib/workspaceTypes.ts";
import { ChatMessageList } from "./ChatMessageList.tsx";
import { ChatScrollArea } from "./ChatScrollArea.tsx";
import { ActionButton } from "./ui/action-button.tsx";
import { EmptyState } from "./ui/empty-state.tsx";

/** Scrollable chat messages timeline with consistent empty and disconnected states. */
export function ChatMessagesTimeline(props: {
  readonly channelId: string;
  readonly channelName: string;
  readonly messages: ReadonlyArray<ChatEntry>;
  readonly hasConversations: boolean;
  readonly hasOlderMessages: boolean;
  readonly onLoadOlder: () => Promise<void>;
  readonly focusedMessage: FocusedChatMessage | null;
  readonly hasThreads: boolean;
  readonly onOpenThread: (parentId: string) => void;
  readonly onToggleReaction: (itemId: string, emoji: string) => void;
  readonly onOpenSources?: (() => void) | undefined;
}) {
  if (props.channelId.length === 0 && props.hasConversations) {
    return (
      <div className="flex-1 px-7 py-10 text-[13.5px] text-ink-muted">Pick a conversation.</div>
    );
  }
  if (props.channelId.length === 0) {
    const cta = props.onOpenSources;
    return (
      <div className="flex flex-1 items-center justify-center">
        <EmptyState
          icon={<MessageSquare size={20} strokeWidth={1.75} />}
          title="No chat channels connected"
          description="Connect Microsoft Teams or Slack to read and reply to channels here."
          actions={
            cta !== undefined ? (
              <ActionButton tone="primary" size="md" onClick={cta}>
                Connect Teams or Slack
              </ActionButton>
            ) : undefined
          }
        />
      </div>
    );
  }
  if (props.messages.length === 0) {
    return (
      <div className="flex-1 overflow-y-auto">
        <div className="px-7 py-10 text-[13.5px] text-ink-muted">
          No messages in {props.channelName} yet.
        </div>
      </div>
    );
  }
  return (
    <ChatScrollArea
      key={props.channelId}
      channelId={props.channelId}
      messages={props.messages}
      hasOlderMessages={props.hasOlderMessages}
      onLoadOlder={props.onLoadOlder}
      openedMessage={props.focusedMessage}
      className="flex min-h-full w-full flex-col justify-end px-7 pb-5"
    >
      <ChatMessageList
        messages={props.messages}
        focusedMessageId={props.focusedMessage?.messageId}
        actions={{
          onOpenThread: props.hasThreads ? props.onOpenThread : undefined,
          onToggleReaction: props.onToggleReaction,
        }}
      />
    </ChatScrollArea>
  );
}
