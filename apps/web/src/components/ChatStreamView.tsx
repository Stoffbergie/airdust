import { type RefObject, useEffect, useEffectEvent, useRef, useState } from "react";

import { findChatHeading } from "../lib/chatHeading.ts";
import type { OpenConversation } from "../lib/useOpenChat.ts";
import type { ChatChannel, DirectMessageThread, InboxItem } from "../lib/workspaceTypes.ts";
import { ChatNotice } from "./ChatNotice.tsx";
import { type ChatTriage, ChatTriageButtons } from "./ChatTriageButtons.tsx";
import { type ConversationActions, ConversationPane } from "./ConversationPane.tsx";

interface ChatStreamViewProps {
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly directMessages: ReadonlyArray<DirectMessageThread>;
  /** Goes up whenever a chat is opened, also the one that is open already. */
  readonly openCount: number;
  /** False for a chat that came back by itself, which leaves the cursor where it is. */
  readonly isForWriting: boolean;
  readonly conversation: OpenConversation;
  readonly conversationActions: ConversationActions;
  /** Absent for a conversation that is not in the Inbox. */
  readonly inboxItem: InboxItem | undefined;
  readonly triage: ChatTriage;
  readonly onSelectChannel: (id: string) => void;
}

/** Leads to a thread with an unread reply while that is closed, as it is in a narrow window. */
function UnreadThreadNotice({ conversation, directMessages }: ChatStreamViewProps) {
  const { channelId, threadParentId, selectThread } = conversation;
  const unreadThreadId = directMessages.find(({ id }) => id === channelId)?.unreadThreadId;
  if (unreadThreadId === undefined || unreadThreadId === threadParentId) return null;
  return (
    <ChatNotice
      title="Unread reply"
      text="in a thread of this chat"
      onOpen={() => selectThread(unreadThreadId)}
    />
  );
}

/** Puts the cursor in the message box of a chat that was opened, unless a message or thread was. */
function useOpenedChatFocus(
  messageBoxRef: RefObject<HTMLDivElement | null>,
  { openCount, conversation, isForWriting }: ChatStreamViewProps,
): void {
  const { focusedMessage, threadParentId } = conversation;
  const isWholeChat = focusedMessage === null && threadParentId === null;
  const focusWhenOpened = useEffectEvent(() => {
    if (isForWriting && isWholeChat) messageBoxRef.current?.focus();
  });
  useEffect(() => {
    if (openCount === 0) return undefined;
    const frame = window.requestAnimationFrame(focusWhenOpened);
    return () => window.cancelAnimationFrame(frame);
  }, [openCount]);
}

/**
 * How often the whole chat was opened. Opening one of its messages is no new visit: that would
 * start at the newest one, which then counts as read.
 */
function useVisitCount({ openCount, conversation }: ChatStreamViewProps): number {
  const [visitCount, setVisitCount] = useState(openCount);
  if (conversation.focusedMessage === null && visitCount !== openCount) setVisitCount(openCount);
  return visitCount;
}

/** A conversation that was opened from the search or a link. */
export function ChatStreamView(props: ChatStreamViewProps) {
  const { conversation, inboxItem, triage, isForWriting } = props;
  const messageBoxRef = useRef<HTMLDivElement>(null);
  const visitCount = useVisitCount(props);
  useOpenedChatFocus(messageBoxRef, props);

  return (
    <ConversationPane
      {...props.conversationActions}
      conversation={{
        ...conversation,
        isThreadPicked: conversation.isThreadPicked && isForWriting,
      }}
      heading={findChatHeading(props, conversation.channelId)}
      triage={inboxItem !== undefined && <ChatTriageButtons item={inboxItem} triage={triage} />}
      notice={<UnreadThreadNotice {...props} />}
      messageBoxRef={messageBoxRef}
      visitCount={visitCount}
      clickCount={isForWriting ? props.openCount : 0}
      onOpenChat={props.onSelectChannel}
    />
  );
}
