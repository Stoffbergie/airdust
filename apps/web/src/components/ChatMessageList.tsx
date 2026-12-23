import type { ChatEntry } from "../lib/workspaceTypes.ts";
import { ChatDividerLine } from "./ChatDividerLine.tsx";
import { ChatMessageRow } from "./ChatMessageRow.tsx";

/** What can be done from a message. Those left out are not offered. */
export interface ChatMessageActions {
  readonly onOpenThread?: ((parentId: string) => void) | undefined;
  readonly onToggleReaction?: ((messageId: string, emoji: string) => void) | undefined;
  readonly onOpenChannel: (channelId: string) => void;
}

/** Messages of a conversation or thread, with a line where a day or the unread ones start. */
export function ChatMessageList(props: {
  readonly messages: ReadonlyArray<ChatEntry>;
  readonly focusedMessageId?: string | undefined;
  readonly firstUnreadId?: string | undefined;
  /** The day shown above the first message already. */
  readonly shownDay?: string | undefined;
  readonly actions: ChatMessageActions;
}) {
  const { messages, firstUnreadId } = props;
  return messages.map((msg, index) => {
    const previousDay = index === 0 ? props.shownDay : messages[index - 1]?.dayLabel;
    const isNewDay = previousDay !== msg.dayLabel;
    const isUnreadStart = msg.id === firstUnreadId;
    return (
      <div key={msg.id}>
        {(isNewDay || isUnreadStart) && (
          <ChatDividerLine
            label={isNewDay ? msg.dayLabel : undefined}
            isUnreadStart={isUnreadStart}
          />
        )}
        <div data-chat-message={msg.id}>
          <ChatMessageRow
            msg={msg}
            isGroupStart={index === 0 || !msg.compact || isNewDay || isUnreadStart}
            isMarked={msg.highlighted || msg.id === props.focusedMessageId}
            actions={props.actions}
          />
        </div>
      </div>
    );
  });
}
