import { Info, Search } from "lucide-react";
import { useRef, useState } from "react";

import { chatDraftKey } from "../lib/chatDelivery.ts";
import { findChatHeading } from "../lib/chatHeading.ts";
import { toSentText } from "../lib/draftText.ts";
import { useOpenedConversation } from "../lib/useConversationReading.ts";
import { useIsCovered } from "../lib/useIsCovered.ts";
import type { StageChatMessageInput } from "../lib/workspaceChatActions.ts";
import type {
  AccountSummary,
  ChannelDetailsView,
  ChatChannel,
  ChatEntry,
  DirectMessageThread,
  FocusedChatMessage,
} from "../lib/workspaceTypes.ts";
import { ChatDetailsInspector } from "./ChatDetailsInspector.tsx";
import { ChatHeaderBar } from "./ChatHeaderBar.tsx";
import { ChatListPane } from "./ChatListPane.tsx";
import type { ChatMessageActions } from "./ChatMessageList.tsx";
import { ChatMessagesTimeline } from "./ChatMessagesTimeline.tsx";
import { ChatPickerModal } from "./ChatPickerModal.tsx";
import { ChatThreadDrawer } from "./ChatThreadDrawer.tsx";
import { LockedComposerBar } from "./LockedComposerBar.tsx";
import { IconButton } from "./ui/icon-button.tsx";

interface ChatStreamViewProps {
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly directMessages: ReadonlyArray<DirectMessageThread>;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly activeChannelId: string;
  /** Goes up whenever a chat is opened, also the one that is open already. */
  readonly openCount: number;
  readonly activeThreadParentId: string | null;
  readonly focusedMessage: FocusedChatMessage | null;
  readonly messages: ReadonlyArray<ChatEntry>;
  readonly threadMessages: ReadonlyArray<ChatEntry>;
  readonly channelDetails: ChannelDetailsView | null;
  readonly hasOlderMessages: boolean;
  readonly onLoadOlderMessages: () => Promise<void>;
  readonly allowSend: boolean;
  readonly revision: number;
  readonly shortcutsDisabled: boolean;
  readonly onSelectChannel: (id: string) => void;
  readonly onSelectThreadParent: (parentId: string | null) => void;
  readonly onSendChatMessage: (input: StageChatMessageInput) => Promise<boolean>;
  readonly onToggleReaction: (itemId: string, emoji: string) => void;
  readonly onOpenSearch: () => void;
  readonly onEnableSend: () => void;
  readonly onOpenSources?: (() => void) | undefined;
}

function resolveActiveChat(props: ChatStreamViewProps) {
  const activeDm = props.directMessages.find((dm) => dm.id === props.activeChannelId);
  const activeChannel = props.channels.find((channel) => channel.id === props.activeChannelId);
  const active = activeDm ?? activeChannel;
  return {
    channelId: active?.id ?? "",
    channelName: active?.name ?? "",
    isDirectMessage: activeDm !== undefined,
    heading: findChatHeading(props, props.activeChannelId),
    hasThreads: activeChannel !== undefined || activeDm?.source === "slack",
    details:
      props.channelDetails?.channelId === active?.id
        ? (props.channelDetails ?? undefined)
        : undefined,
  };
}

/** The picked thread, once its first message or any of its replies is there to show. */
function resolveOpenThread(props: ChatStreamViewProps) {
  const { activeThreadParentId: parentId, messages, threadMessages } = props;
  if (parentId === null) return undefined;
  const parentMessage = [...messages, ...threadMessages].find((msg) => msg.id === parentId);
  const replies = threadMessages.filter((msg) => msg.id !== parentId);
  return parentMessage === undefined && replies.length === 0
    ? undefined
    : { parentId, parentMessage, replies };
}

/**
 * The pane beside a conversation: a thread, or the details once asked for. Where it lies over the
 * conversation, going somewhere else closes the details, or they would hide what was picked.
 */
function useSidePane(options: {
  readonly view: ChatStreamViewProps;
  readonly chat: ReturnType<typeof resolveActiveChat>;
  readonly hasThread: boolean;
  readonly conversationRef: React.RefObject<HTMLElement | null>;
}) {
  const { chat, hasThread } = options;
  const { channelId } = chat;
  const { focusedMessage } = options.view;
  const [wantsDetails, setWantsDetails] = useState(false);
  const [place, setPlace] = useState({ channelId, focusedMessage });
  const canShowDetails = !hasThread && !chat.isDirectMessage && chat.details !== undefined;
  const showsDetails = wantsDetails && canShowDetails;
  const hasSidePane = showsDetails || hasThread;
  const isCovered = useIsCovered(options.conversationRef, hasSidePane);
  if (place.channelId !== channelId || place.focusedMessage !== focusedMessage) {
    setPlace({ channelId, focusedMessage });
    if (isCovered) setWantsDetails(false);
  }
  return { showsDetails, setWantsDetails, hasSidePane, isCovered };
}

function ConversationPane(props: {
  readonly view: ChatStreamViewProps;
  readonly chat: ReturnType<typeof resolveActiveChat>;
  readonly showsDetails: boolean;
  /** In a narrow window the pane beside a conversation lies over it. */
  readonly hasSidePane: boolean;
  readonly isCovered: boolean;
  readonly conversationRef: React.RefObject<HTMLDivElement | null>;
  readonly actions: ChatMessageActions;
  readonly composerRef: React.RefObject<HTMLDivElement | null>;
  readonly onToggleDetails: () => void;
}) {
  const { view, chat, composerRef } = props;
  const { channelId } = chat;
  return (
    <div
      ref={props.conversationRef}
      className={`@container flex min-w-0 flex-1 flex-col overflow-hidden ${props.hasSidePane ? "@max-[700px]/chat:invisible" : ""}`}
    >
      <ChatHeaderBar heading={chat.heading}>
        {channelId.length > 0 && (
          <IconButton label="Search" shortcut="⌘K" onClick={view.onOpenSearch}>
            <Search size={16} strokeWidth={2} />
          </IconButton>
        )}
        {channelId.length > 0 && !chat.isDirectMessage && (
          <IconButton
            label="Channel details"
            isPressed={props.showsDetails}
            onClick={props.onToggleDetails}
          >
            <Info size={16} strokeWidth={2} />
          </IconButton>
        )}
      </ChatHeaderBar>
      <ChatMessagesTimeline
        channelId={channelId}
        revision={view.revision}
        isLoaded={chat.details !== undefined}
        isCovered={props.isCovered}
        messages={view.messages}
        readUpToMs={chat.details?.readUpToMs}
        lastLooked={chat.details?.lastLooked}
        focusedMessage={view.focusedMessage}
        actions={props.actions}
        hasConversations={view.channels.length + view.directMessages.length > 0}
        hasOlderMessages={view.hasOlderMessages}
        onLoadOlder={view.onLoadOlderMessages}
        onOpenSources={view.onOpenSources}
      />
      {channelId.length > 0 && (
        <LockedComposerBar
          key={channelId}
          isChat
          draftKey={chatDraftKey(channelId)}
          inputRef={composerRef}
          label={`Message ${chat.channelName}`}
          allowSend={view.allowSend}
          onEnableSend={view.onEnableSend}
          onSend={(text, _recipients, _files, sendId) =>
            view.onSendChatMessage({ sendId, channelId, ...toSentText(text, "plain") })
          }
        />
      )}
    </div>
  );
}

/** Teams and Slack conversations: the list, the picked one, and its thread or details beside it. */
export function ChatStreamView(props: ChatStreamViewProps) {
  const [pickerOpen, setPickerOpen] = useState(false);
  const composerRef = useRef<HTMLDivElement>(null);
  const conversationRef = useRef<HTMLDivElement>(null);
  const chat = resolveActiveChat(props);
  const { channelId, details } = chat;
  useOpenedConversation(channelId);
  const openThread = channelId.length > 0 ? resolveOpenThread(props) : undefined;
  const { showsDetails, setWantsDetails, hasSidePane, isCovered } = useSidePane({
    view: props,
    chat,
    hasThread: openThread !== undefined,
    conversationRef,
  });

  const selectConversation = (id: string) => {
    props.onSelectThreadParent(null);
    props.onSelectChannel(id);
  };
  const writeInConversation = (id: string) => {
    selectConversation(id);
    window.requestAnimationFrame(() => composerRef.current?.focus());
  };
  const handleNewChatMessage = () => {
    const [first, second] = [...props.channels, ...props.directMessages];
    if (first === undefined) props.onOpenSources?.();
    else if (second === undefined) writeInConversation(first.id);
    else setPickerOpen(true);
  };
  const actions: ChatMessageActions = {
    onOpenThread: chat.hasThreads ? props.onSelectThreadParent : undefined,
    onToggleReaction: props.onToggleReaction,
    onOpenChannel: writeInConversation,
  };

  return (
    <>
      <ChatListPane
        channels={props.channels}
        directMessages={props.directMessages}
        accounts={props.accounts}
        activeChatId={channelId}
        openCount={props.openCount}
        shortcutsDisabled={props.shortcutsDisabled || pickerOpen}
        onSelectChat={selectConversation}
        onOpenSearch={props.onOpenSearch}
        onOpenCompose={handleNewChatMessage}
      />
      <main className="airdust-sheet-canvas @container/chat relative flex min-w-0 overflow-hidden">
        <ConversationPane
          view={props}
          chat={chat}
          showsDetails={showsDetails}
          hasSidePane={hasSidePane}
          isCovered={isCovered}
          conversationRef={conversationRef}
          actions={actions}
          composerRef={composerRef}
          onToggleDetails={() => {
            props.onSelectThreadParent(null);
            setWantsDetails(!showsDetails);
          }}
        />
        {showsDetails && details !== undefined && (
          <ChatDetailsInspector
            details={details}
            messageBoxRef={composerRef}
            onOpenChat={selectConversation}
            onClose={() => setWantsDetails(false)}
          />
        )}
        {openThread !== undefined && (
          <ChatThreadDrawer
            key={openThread.parentId}
            channelId={channelId}
            channelName={chat.channelName}
            {...openThread}
            focusedMessage={props.focusedMessage}
            revision={props.revision}
            allowSend={props.allowSend}
            actions={actions}
            messageBoxRef={composerRef}
            onEnableSend={props.onEnableSend}
            onSendReply={props.onSendChatMessage}
            onClose={() => props.onSelectThreadParent(null)}
          />
        )}
      </main>
      {pickerOpen && (
        <ChatPickerModal
          channels={props.channels}
          directMessages={props.directMessages}
          onPick={(id) => {
            writeInConversation(id);
            setPickerOpen(false);
          }}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </>
  );
}
