import { useRef, useState } from "react";

import { chatDraftKey } from "../lib/chatDelivery.ts";
import { useOpenedConversation } from "../lib/useConversationReading.ts";
import { useIsCovered } from "../lib/useIsCovered.ts";
import { useIsWideWindow } from "../lib/useIsWideWindow.ts";
import type { StageChatMessageInput } from "../lib/workspaceChatActions.ts";
import type {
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

interface ChatStreamViewProps {
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly directMessages: ReadonlyArray<DirectMessageThread>;
  readonly activeChannelId: string;
  readonly activeThreadParentId: string | null;
  readonly focusedMessage: FocusedChatMessage | null;
  readonly messages: ReadonlyArray<ChatEntry>;
  readonly threadMessages: ReadonlyArray<ChatEntry>;
  readonly channelDetails: ChannelDetailsView | null;
  readonly hasOlderMessages: boolean;
  readonly onLoadOlderMessages: () => Promise<void>;
  readonly allowSend: boolean;
  readonly revision: number;
  readonly onSelectChannel: (id: string) => void;
  readonly onSelectThreadParent: (parentId: string | null) => void;
  readonly onSendChatMessage: (input: StageChatMessageInput) => Promise<boolean>;
  readonly onToggleReaction: (itemId: string, emoji: string) => void;
  readonly onOpenSearch: () => void;
  readonly onEnableSend: () => void;
  readonly onOpenSources?: (() => void) | undefined;
}

function resolveActiveChatMeta(props: ChatStreamViewProps) {
  const activeDm = props.directMessages.find((dm) => dm.id === props.activeChannelId) ?? null;
  const activeChannel = props.channels.find((ch) => ch.id === props.activeChannelId);
  const workspaceName = activeDm?.workspaceName ?? activeChannel?.workspaceName ?? "";
  return {
    activeDm,
    channelId: activeDm?.id ?? activeChannel?.id ?? "",
    channelName: activeDm?.name ?? activeChannel?.name ?? "Chats",
    workspaceName,
    hasThreads: activeChannel !== undefined || activeDm?.source === "slack",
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

function ChatMainCanvas(props: {
  readonly view: ChatStreamViewProps;
  readonly meta: ReturnType<typeof resolveActiveChatMeta>;
  readonly showsDetails: boolean;
  readonly openThread: ReturnType<typeof resolveOpenThread>;
  readonly actions: ChatMessageActions;
  readonly composerRef: React.RefObject<HTMLTextAreaElement | null>;
  readonly onSelectConversation: (id: string) => void;
  readonly onToggleDetails: () => void;
  readonly onCloseThread: () => void;
}) {
  const { view, meta, openThread } = props;
  const conversationRef = useRef<HTMLDivElement>(null);
  const isCovered = useIsCovered(conversationRef, openThread !== undefined);
  return (
    <main className="airdust-sheet-canvas @container/chat relative flex min-w-0 overflow-hidden">
      <div
        ref={conversationRef}
        className={`flex min-w-0 flex-1 flex-col overflow-hidden ${openThread === undefined ? "" : "@max-[700px]/chat:invisible"}`}
      >
        <ChatHeaderBar
          activeDm={meta.activeDm}
          channelId={meta.channelId}
          channelName={meta.channelName}
          subtitle={meta.workspaceName}
          showsDetails={props.showsDetails}
          onOpenSearch={view.onOpenSearch}
          onToggleDetails={props.onToggleDetails}
        />
        <div className="relative flex min-h-0 flex-1 overflow-hidden">
          <div className="@container flex min-w-0 flex-1 flex-col overflow-hidden">
            <ChatMessagesTimeline
              channelId={meta.channelId}
              isLoaded={view.channelDetails?.channelId === meta.channelId}
              isCovered={isCovered}
              messages={view.messages}
              focusedMessage={view.focusedMessage}
              actions={props.actions}
              hasConversations={view.channels.length + view.directMessages.length > 0}
              hasOlderMessages={view.hasOlderMessages}
              onLoadOlder={view.onLoadOlderMessages}
              onOpenSources={view.onOpenSources}
            />
            {meta.channelId.length > 0 && (
              <LockedComposerBar
                key={meta.channelId}
                isChat
                draftKey={chatDraftKey(meta.channelId)}
                inputRef={props.composerRef}
                placeholder={`Message ${meta.channelName}...`}
                lockedAccount=""
                allowSend={view.allowSend}
                onEnableSend={view.onEnableSend}
                onSend={(body, _recipients, _files, sendId) =>
                  view.onSendChatMessage({ sendId, channelId: meta.channelId, body })
                }
              />
            )}
          </div>
          {props.showsDetails && view.channelDetails !== null && (
            <ChatDetailsInspector
              details={view.channelDetails}
              onStartDm={props.onSelectConversation}
            />
          )}
        </div>
      </div>
      {openThread !== undefined && (
        <ChatThreadDrawer
          key={openThread.parentId}
          channelId={meta.channelId}
          channelName={meta.channelName}
          {...openThread}
          focusedMessage={view.focusedMessage}
          revision={view.revision}
          allowSend={view.allowSend}
          actions={props.actions}
          messageBoxRef={props.composerRef}
          onEnableSend={view.onEnableSend}
          onSendReply={view.onSendChatMessage}
          onClose={props.onCloseThread}
        />
      )}
    </main>
  );
}

/** Live Teams & Slack chat workspace with chat-native New Message picker and composer focus. */
export function ChatStreamView(props: ChatStreamViewProps) {
  const isWideWindow = useIsWideWindow();
  const [detailsChoice, setDetailsChoice] = useState<boolean | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const meta = resolveActiveChatMeta(props);
  useOpenedConversation(meta.channelId);
  const openThread = meta.channelId.length > 0 ? resolveOpenThread(props) : undefined;
  const showsDetails =
    (detailsChoice ?? isWideWindow) &&
    openThread === undefined &&
    meta.activeDm === null &&
    props.channelDetails?.channelId === meta.channelId;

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
    onOpenThread: meta.hasThreads ? props.onSelectThreadParent : undefined,
    onToggleReaction: props.onToggleReaction,
    onOpenChannel: writeInConversation,
  };

  return (
    <>
      <ChatListPane
        channels={props.channels}
        directMessages={props.directMessages}
        activeChannelId={meta.channelId}
        activeDmId={meta.activeDm?.id ?? null}
        onSelectChannel={selectConversation}
        onSelectDm={selectConversation}
        onOpenSearch={props.onOpenSearch}
        onOpenCompose={handleNewChatMessage}
      />
      <ChatMainCanvas
        view={props}
        meta={meta}
        showsDetails={showsDetails}
        openThread={openThread}
        actions={actions}
        composerRef={composerRef}
        onSelectConversation={selectConversation}
        onToggleDetails={() => {
          props.onSelectThreadParent(null);
          setDetailsChoice(!showsDetails);
        }}
        onCloseThread={() => props.onSelectThreadParent(null)}
      />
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
