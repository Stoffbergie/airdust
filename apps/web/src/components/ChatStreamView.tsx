import { type RefObject, useRef, useState } from "react";

import { findChatHeading } from "../lib/chatHeading.ts";
import { readMessageArrival } from "../lib/inboxItems.ts";
import { canStartChats, findChatSourceToConnect } from "../lib/newChatDirectory.ts";
import { useClickedConversationReading } from "../lib/useConversationReading.ts";
import { hasRoomBeside } from "../lib/useIsCovered.ts";
import type { OpenConversation } from "../lib/useOpenChat.ts";
import type {
  AccountSummary,
  ChatChannel,
  ConfiguredSourceId,
  DirectMessageThread,
  InboxItem,
  NewChatPersonRef,
} from "../lib/workspaceTypes.ts";
import { ChatListPane } from "./ChatListPane.tsx";
import { ChatNotice } from "./ChatNotice.tsx";
import { type ChatTriage, ChatTriageButtons } from "./ChatTriageButtons.tsx";
import { type ConversationActions, ConversationPane } from "./ConversationPane.tsx";
import { NewChatModal } from "./NewChatModal.tsx";

interface ChatStreamViewProps {
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly directMessages: ReadonlyArray<DirectMessageThread>;
  readonly accounts: ReadonlyArray<AccountSummary>;
  /** Goes up whenever a chat is opened, also the one that is open already. */
  readonly openCount: number;
  readonly messageBoxRef: RefObject<HTMLDivElement | null>;
  readonly conversation: OpenConversation;
  readonly conversationActions: ConversationActions;
  /** Absent for a conversation that is not in the Inbox. */
  readonly inboxItem: InboxItem | undefined;
  readonly triage: ChatTriage;
  readonly shortcutsDisabled: boolean;
  /** Whether the list to start a new chat from is open. */
  readonly isPicking: boolean;
  /** Who New chat starts with, or nobody. */
  readonly newChatPerson: NewChatPersonRef | undefined;
  readonly onChangePicking: (isPicking: boolean) => void;
  /** Its unread thread opens along with it when asked to. */
  readonly onSelectChannel: (id: string, withUnreadThread: boolean) => void;
  readonly onRefreshSnapshot?: (() => Promise<void>) | undefined;
  readonly onOpenSources: (source: ConfiguredSourceId) => void;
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

/** Whether somebody else wrote in the chat of a row after a moment. */
function hasNewsSince(item: InboxItem | undefined, sinceMs: number): boolean {
  return item !== undefined && readMessageArrival(item) > sinceMs;
}

/** Teams and Slack conversations: the list, and the picked one. */
export function ChatStreamView(props: ChatStreamViewProps) {
  const { conversation, inboxItem, messageBoxRef } = props;
  const [clickCount, setClickCount] = useState(0);
  const paneRef = useRef<HTMLElement>(null);
  const [keptUnread, setKeptUnread] = useState<{
    readonly channelId: string;
    readonly arrivedAt: number;
    readonly openCount: number;
  } | null>(null);
  const isHeldUnread =
    keptUnread !== null &&
    keptUnread.channelId === conversation.channelId &&
    keptUnread.openCount === props.openCount &&
    !hasNewsSince(inboxItem, keptUnread.arrivedAt);
  if (keptUnread !== null && !isHeldUnread) setKeptUnread(null);

  const selectConversation = (id: string, withUnreadThread = false) => {
    setKeptUnread(null);
    props.onSelectChannel(id, withUnreadThread);
  };
  const markClickedRead = useClickedConversationReading(conversation);
  const triage: ChatTriage = {
    ...props.triage,
    onSetUnread: async (id, unread) => {
      const hold =
        unread && inboxItem !== undefined
          ? {
              channelId: conversation.channelId,
              arrivedAt: readMessageArrival(inboxItem),
              openCount: props.openCount,
            }
          : null;
      setKeptUnread(hold);
      const ok = await props.triage.onSetUnread(id, unread);
      if (!ok && hold !== null) setKeptUnread((cur) => (cur === hold ? null : cur));
      return ok;
    },
  };
  const writeInConversation = (id: string, withUnreadThread = false) => {
    selectConversation(id, withUnreadThread);
    setClickCount((count) => count + 1);
    window.requestAnimationFrame(() => messageBoxRef.current?.focus());
  };
  const openSources = () => props.onOpenSources(findChatSourceToConnect(props.accounts));
  const startChat = () => (canStartChats(props) ? props.onChangePicking(true) : openSources());
  const handleOpenedNewChat = (id: string, sentMessage: boolean) => {
    if (sentMessage) selectConversation(id);
    else writeInConversation(id);
    props.onChangePicking(false);
  };

  return (
    <>
      <ChatListPane
        channels={props.channels}
        directMessages={props.directMessages}
        accounts={props.accounts}
        activeChatId={conversation.channelId}
        openCount={props.openCount}
        shortcutsDisabled={props.shortcutsDisabled}
        onSelectChat={(id, { isClick }) => {
          const withUnreadThread = hasRoomBeside(paneRef.current);
          if (!isClick) {
            setClickCount(0);
            selectConversation(id, withUnreadThread);
            return;
          }
          writeInConversation(id, withUnreadThread);
          markClickedRead(id);
        }}
        onOpenSearch={props.conversationActions.onOpenSearch}
        onOpenCompose={startChat}
      />
      <ConversationPane
        {...props.conversationActions}
        conversation={{ ...conversation, isOpened: conversation.isOpened && !isHeldUnread }}
        heading={findChatHeading(props, conversation.channelId)}
        hasConversations={props.channels.length + props.directMessages.length > 0}
        triage={inboxItem !== undefined && <ChatTriageButtons item={inboxItem} triage={triage} />}
        notice={<UnreadThreadNotice {...props} />}
        messageBoxRef={messageBoxRef}
        clickCount={clickCount}
        paneRef={paneRef}
        onOpenChat={writeInConversation}
        onOpenSources={openSources}
      />
      {props.isPicking && (
        <NewChatModal
          {...props.conversationActions}
          startWith={props.newChatPerson}
          channels={props.channels}
          directMessages={props.directMessages}
          onRefreshSnapshot={props.onRefreshSnapshot}
          onOpened={handleOpenedNewChat}
          onClose={() => props.onChangePicking(false)}
        />
      )}
    </>
  );
}
