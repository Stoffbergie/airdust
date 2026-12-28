import { useRef, useState } from "react";

import { isChatSource } from "@airdust/shared/chatSources";

import { findChatHeading } from "../lib/chatHeading.ts";
import { useClickedConversationReading } from "../lib/useConversationReading.ts";
import { hasRoomBeside } from "../lib/useIsCovered.ts";
import type { OpenConversation } from "../lib/useOpenChat.ts";
import type {
  AccountSummary,
  ChatChannel,
  DirectMessageThread,
  InboxItem,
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
  readonly conversation: OpenConversation;
  readonly conversationActions: ConversationActions;
  /** Absent for a conversation that is not in the Inbox. */
  readonly inboxItem: InboxItem | undefined;
  readonly triage: ChatTriage;
  readonly shortcutsDisabled: boolean;
  /** Whether the list to start a new chat from is open. */
  readonly isPicking: boolean;
  readonly onChangePicking: (isPicking: boolean) => void;
  /** Its unread thread opens along with it when asked to. */
  readonly onSelectChannel: (id: string, withUnreadThread: boolean) => void;
  readonly onRefreshSnapshot?: (() => Promise<void>) | undefined;
  readonly onOpenSources: () => void;
}

/** Whether a new chat can go anywhere, which it cannot in WhatsApp. */
function hasChatDestination(props: ChatStreamViewProps): boolean {
  const canStartIn = (source: string) => isChatSource(source) && source !== "whatsapp";
  return (
    props.accounts.some((a) => canStartIn(a.source) && a.enabled && !a.id.endsWith(":detected")) ||
    props.channels.length > 0 ||
    props.directMessages.some((dm) => canStartIn(dm.source))
  );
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

/** Teams and Slack conversations: the list, and the picked one. */
export function ChatStreamView(props: ChatStreamViewProps) {
  const { conversation, inboxItem } = props;
  const messageBoxRef = useRef<HTMLDivElement>(null);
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
    (inboxItem?.arrivedAt === undefined || inboxItem.arrivedAt <= keptUnread.arrivedAt);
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
              arrivedAt: inboxItem.arrivedAt,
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
  const handleNewChatMessage = () =>
    hasChatDestination(props) ? props.onChangePicking(true) : props.onOpenSources();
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
        onOpenCompose={handleNewChatMessage}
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
        onOpenSources={props.onOpenSources}
      />
      {props.isPicking && (
        <NewChatModal
          channels={props.channels}
          directMessages={props.directMessages}
          allowSend={props.conversationActions.allowSend}
          onEnableSend={props.conversationActions.onEnableSend}
          onRefreshSnapshot={props.onRefreshSnapshot}
          onSendChatMessage={props.conversationActions.onSendChatMessage}
          onOpened={handleOpenedNewChat}
          onClose={() => props.onChangePicking(false)}
        />
      )}
    </>
  );
}
