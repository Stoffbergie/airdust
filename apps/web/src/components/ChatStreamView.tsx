import { useRef, useState } from "react";

import { chatDraftKey } from "../lib/chatDelivery.ts";
import { resolveThreadParent } from "../lib/useChatLoader.ts";
import { useOpenedConversation } from "../lib/useConversationReading.ts";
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
  readonly threadReplies: ReadonlyArray<ChatEntry>;
  readonly channelDetails: ChannelDetailsView | null;
  readonly hasOlderMessages: boolean;
  readonly onLoadOlderMessages: () => Promise<void>;
  readonly allowSend: boolean;
  readonly onSelectChannel: (id: string) => void;
  readonly onSelectThreadParent: (parentId: string | null) => void;
  readonly onSendChatMessage: (conversationKey: string, body: string) => Promise<boolean>;
  readonly onAddThreadReply: (
    channelId: string,
    parentId: string,
    body: string,
  ) => Promise<boolean>;
  readonly onToggleReaction: (itemId: string, emoji: string) => void;
  readonly onOpenSearch: () => void;
  readonly onEnableSend: () => void;
  readonly onOpenSources?: (() => void) | undefined;
}

function resolveActiveChatMeta(props: ChatStreamViewProps) {
  const activeDm = props.directMessages.find((dm) => dm.id === props.activeChannelId) ?? null;
  const activeChannel = props.channels.find((ch) => ch.id === props.activeChannelId);
  const detailsSubtitle =
    props.channelDetails !== null
      ? `${props.channelDetails.sourceLabel} · ${String(props.channelDetails.memberCount)} members`
      : (activeChannel?.workspaceName ?? "");
  return {
    activeDm,
    channelId: activeDm?.id ?? activeChannel?.id ?? "",
    channelName: activeDm?.name ?? activeChannel?.name ?? "Chats",
    subtitle: detailsSubtitle,
    lockedWorkspace: activeDm !== null ? "Direct message" : (activeChannel?.workspaceName ?? ""),
  };
}

function ChatMainCanvas(props: {
  readonly view: ChatStreamViewProps;
  readonly meta: ReturnType<typeof resolveActiveChatMeta>;
  readonly activeRightPane: "none" | "thread" | "details";
  readonly showDetails: boolean;
  readonly showThread: boolean;
  readonly resolvedParentId: string | null;
  readonly parentMessage: ChatEntry | undefined;
  readonly composerRef: React.RefObject<HTMLTextAreaElement | null>;
  readonly onOpenThread: (parentId: string) => void;
  readonly onSelectConversation: (id: string) => void;
  readonly onToggleRightPane: (pane: "thread" | "details") => void;
  readonly onCloseThread: () => void;
}) {
  const { view, meta } = props;
  return (
    <main className="airdust-sheet-canvas flex min-w-0 overflow-hidden">
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <ChatHeaderBar
          activeDm={meta.activeDm}
          channelId={meta.channelId}
          channelName={meta.channelName}
          subtitle={meta.subtitle}
          rightPane={props.activeRightPane}
          onOpenSearch={view.onOpenSearch}
          onToggleRightPane={props.onToggleRightPane}
        />
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
            <ChatMessagesTimeline
              channelId={meta.channelId}
              channelName={meta.channelName}
              messages={view.messages}
              focusedMessage={view.focusedMessage}
              onOpenThread={props.onOpenThread}
              onToggleReaction={view.onToggleReaction}
              hasConversations={view.channels.length + view.directMessages.length > 0}
              hasOlderMessages={view.hasOlderMessages}
              onLoadOlder={view.onLoadOlderMessages}
              onOpenSources={view.onOpenSources}
            />
            {meta.channelId.length > 0 && (
              <div className={props.showThread ? "opacity-65" : ""}>
                <LockedComposerBar
                  key={meta.channelId}
                  draftKey={chatDraftKey(meta.channelId)}
                  inputRef={props.composerRef}
                  placeholder={`Message ${meta.channelName}...`}
                  lockedAccount={meta.lockedWorkspace}
                  allowSend={view.allowSend}
                  onEnableSend={view.onEnableSend}
                  onSend={(body) => view.onSendChatMessage(meta.channelId, body)}
                />
              </div>
            )}
          </div>
          {props.showDetails && view.channelDetails !== null && (
            <ChatDetailsInspector
              details={view.channelDetails}
              onStartDm={props.onSelectConversation}
            />
          )}
        </div>
      </div>
      {props.showThread && props.resolvedParentId !== null && (
        <ChatThreadDrawer
          key={`${meta.channelId}:${props.resolvedParentId}`}
          draftKey={chatDraftKey(meta.channelId, props.resolvedParentId)}
          parentMessage={props.parentMessage}
          replies={view.threadReplies}
          focusedMessage={view.focusedMessage}
          workspaceLabel={meta.lockedWorkspace}
          onAddReply={(body) =>
            view.onAddThreadReply(meta.channelId, props.resolvedParentId ?? "", body)
          }
          onClose={props.onCloseThread}
        />
      )}
    </main>
  );
}

/** Live Teams & Slack chat workspace with chat-native New Message picker and composer focus. */
export function ChatStreamView(props: ChatStreamViewProps) {
  const [rightPane, setRightPane] = useState<"none" | "thread" | "details">("details");
  const { activeChannelId, activeThreadParentId, focusedMessage } = props;
  const [shown, setShown] = useState<{
    readonly channelId: string;
    readonly threadParentId: string | null;
    readonly focusedMessage: FocusedChatMessage | null;
  }>({ channelId: activeChannelId, threadParentId: activeThreadParentId, focusedMessage: null });
  if (
    shown.channelId !== activeChannelId ||
    shown.threadParentId !== activeThreadParentId ||
    shown.focusedMessage !== focusedMessage
  ) {
    setShown({ channelId: activeChannelId, threadParentId: activeThreadParentId, focusedMessage });
    if (activeThreadParentId !== null) setRightPane("thread");
    else if (rightPane === "thread") setRightPane("none");
  }
  const [pickerOpen, setPickerOpen] = useState(false);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const meta = resolveActiveChatMeta(props);
  useOpenedConversation(meta.channelId);
  const resolvedParentId = resolveThreadParent(props.activeThreadParentId, props.messages);
  const parentMessage =
    resolvedParentId !== null ? props.messages.find((m) => m.id === resolvedParentId) : undefined;
  const showDetails =
    rightPane === "details" && meta.activeDm === null && props.channelDetails !== null;
  const showThread = rightPane === "thread" && resolvedParentId !== null;
  let activeRightPane: "none" | "thread" | "details" = "none";
  if (showDetails) activeRightPane = "details";
  else if (showThread) activeRightPane = "thread";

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
        activeRightPane={activeRightPane}
        showDetails={showDetails}
        showThread={showThread}
        resolvedParentId={resolvedParentId}
        parentMessage={parentMessage}
        composerRef={composerRef}
        onOpenThread={(parentId) => {
          props.onSelectThreadParent(parentId);
          setRightPane("thread");
        }}
        onSelectConversation={selectConversation}
        onToggleRightPane={(pane) => setRightPane((prev) => (prev === pane ? "none" : pane))}
        onCloseThread={() => setRightPane("none")}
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
