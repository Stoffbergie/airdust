import { type ComponentProps, memo, useContext, useRef } from "react";

import type { QuotedMessageView } from "@airdust/contracts";

import type { ChatEntry, FocusedChatMessage } from "../../../workspace/workspaceTypes.ts";
import { ChatDividerLine } from "../conversation/ChatDividerLine.tsx";
import type { UnreadStart } from "../conversation/useFirstUnread.ts";
import { ChatSpotlightContext } from "../finder/chatSpotlight.ts";
import { ChatMessageRow } from "./ChatMessageRow.tsx";
import { isHiddenMessage, type ShownMessage } from "./messageDeletions.ts";
import { useRisingWords } from "./risingWords.ts";
import { toMessageKey } from "./sendingMessages.ts";

/** What can be done from a message. Those left out are not offered. */
export interface ChatMessageActions {
  readonly onOpenThread?: ((parentId: string) => void) | undefined;
  readonly onToggleReaction?: ((messageId: string, emoji: string) => void) | undefined;
  /** Starts a text that answers a message with a quote, in an app without threads. */
  readonly onReply?: ((msg: ChatEntry) => void) | undefined;
  readonly onOpenChannel: (channelId: string) => void;
  /** Puts words in the message box below, for the person to send. */
  readonly onWriteText?: ((text: string) => void) | undefined;
  readonly onOpenQuoted?:
    | ((quoted: QuotedMessageView, isClick: boolean) => Promise<void>)
    | undefined;
  /** Whether own messages can be changed in Teams and Slack. */
  readonly allowSend: boolean;
  /** Names the message box below. Without one, own messages are not changed. */
  readonly boxKey?: string | undefined;
  /** False where own messages have no menu, as not each of them can be changed. */
  readonly hasOwnMenu?: boolean | undefined;
}

interface ChatMessageListProps {
  readonly messages: ReadonlyArray<ShownMessage>;
  /** Those before this place are not drawn yet. */
  readonly drawnFrom?: number | undefined;
  readonly focusedMessage?: FocusedChatMessage | null | undefined;
  readonly litCount?: number | undefined;
  readonly unreadStart?: UnreadStart | undefined;
  /** The day of what stands above the first message already. */
  readonly shownDay?: string | undefined;
  readonly actions: ChatMessageActions;
}

/** What starts at a message: a day that needs a line, the unread ones, or a group of one person. */
function describeStart(props: ChatMessageListProps, index: number) {
  const msg = props.messages[index];
  if (msg === undefined) return { isNewDay: false, isUnreadStart: false, isGroupStart: true };
  const previousDay = index === 0 ? props.shownDay : props.messages[index - 1]?.dayLabel;
  const isNewDay = previousDay !== undefined && previousDay !== msg.dayLabel;
  const isUnreadStart = msg.id === props.unreadStart?.messageId;
  return {
    isNewDay,
    isUnreadStart,
    isGroupStart: index === 0 || !msg.compact || isNewDay || isUnreadStart,
  };
}

/** The one line above a message, also when a day and the unread ones both start there. */
function StartLine(props: {
  readonly day: string | undefined;
  readonly isUnreadStart: boolean;
  readonly lastLooked: string | undefined;
}) {
  const { day, isUnreadStart, lastLooked } = props;
  if (!isUnreadStart) return day !== undefined && <ChatDividerLine label={day} />;
  if (day === undefined) {
    const looked = lastLooked === undefined ? undefined : `Last looked ${lastLooked}`;
    return <ChatDividerLine label="New" note={looked} />;
  }
  const looked = lastLooked === undefined ? "New" : `New, last looked ${lastLooked}`;
  return <ChatDividerLine label={day} note={looked} />;
}

/** One message, drawn again only when it changed. It steps back while someone else is pointed out. */
const ListedMessage = memo(function ListedMessage(props: ComponentProps<typeof ChatMessageRow>) {
  const { msg } = props;
  const { personId } = useContext(ChatSpotlightContext);
  const messageRef = useRef<HTMLDivElement>(null);
  useRisingWords(messageRef, {
    isSending: msg.delivery?.state === "sending",
    writtenAtMs: msg.createdAt,
  });
  const isDimmed = personId !== undefined && msg.authorId !== personId;
  return (
    <div
      ref={messageRef}
      data-chat-message={msg.id}
      data-message-key={toMessageKey(msg)}
      hidden={isHiddenMessage(msg)}
      className={`transition-opacity duration-[180ms] ${isDimmed ? "opacity-[0.58]" : ""}`}
    >
      <ChatMessageRow {...props} />
    </div>
  );
});

/**
 * Messages of a conversation or thread, with a line where another day or the unread ones start. The
 * first day has no line, so its messages say the day beside their time.
 */
export function ChatMessageList(props: ChatMessageListProps) {
  const { messages, drawnFrom = 0, focusedMessage, unreadStart, shownDay } = props;
  const litId = focusedMessage?.isUnmarked === true ? undefined : focusedMessage?.messageId;
  const firstDay = shownDay ?? messages[0]?.dayLabel;
  return messages.map((msg, index) => {
    if (index < drawnFrom) return null;
    const start = describeStart(props, index);
    const isFirstDrawn = index === drawnFrom && !start.isNewDay;
    const needsDay = shownDay === undefined && (msg.dayLabel === firstDay || isFirstDrawn);
    return (
      <div key={toMessageKey(msg)}>
        <StartLine
          day={start.isNewDay ? msg.dayLabel : undefined}
          isUnreadStart={start.isUnreadStart}
          lastLooked={unreadStart?.lastLooked}
        />
        <ListedMessage
          msg={msg}
          time={needsDay && msg.dayLabel !== "Today" ? `${msg.dayLabel}, ${msg.time}` : msg.time}
          isGroupStart={start.isGroupStart}
          isGroupEnd={describeStart(props, index + 1).isGroupStart}
          litKey={msg.id === litId ? (props.litCount ?? 0) : undefined}
          actions={props.actions}
        />
      </div>
    );
  });
}
