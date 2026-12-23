import { MessageSquare } from "lucide-react";

import type { ChatEntry, FocusedChatMessage } from "../lib/workspaceTypes.ts";
import { ChatMessageRow } from "./ChatMessageRow.tsx";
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
      className="flex min-h-full w-full flex-col justify-end gap-0.5 px-7 py-5"
    >
      {props.messages.map((msg, idx) => (
        <div key={msg.id}>
          {(idx === 0 || props.messages[idx - 1]?.dayLabel !== msg.dayLabel) && (
            <div className="my-3 flex items-center gap-3 text-[11.5px] font-medium text-ink-muted">
              <span className="h-px flex-1 bg-hairline" />
              <span>{msg.dayLabel}</span>
              <span className="h-px flex-1 bg-hairline" />
            </div>
          )}
          <div data-chat-message={msg.id}>
            <ChatMessageRow
              msg={msg}
              focused={msg.id === props.focusedMessage?.messageId}
              onOpenThread={
                props.hasThreads && msg.parentId === undefined
                  ? () => props.onOpenThread(msg.id)
                  : undefined
              }
              onToggleReaction={(emoji) => props.onToggleReaction(msg.id, emoji)}
            />
          </div>
        </div>
      ))}
    </ChatScrollArea>
  );
}
