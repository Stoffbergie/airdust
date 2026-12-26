import { Info, Search } from "lucide-react";
import { type ReactNode, type RefObject, useRef, useState } from "react";

import { chatDraftKey } from "../lib/chatDelivery.ts";
import type { ChatHeading } from "../lib/chatHeading.ts";
import { ChatSpotlightContext, useChatSpotlight } from "../lib/chatSpotlight.ts";
import { toSentText } from "../lib/draftText.ts";
import { useOpenedConversation } from "../lib/useConversationReading.ts";
import { useIsCovered } from "../lib/useIsCovered.ts";
import type { OpenConversation } from "../lib/useOpenChat.ts";
import type { StageChatMessageInput } from "../lib/workspaceChatActions.ts";
import { ChatDetailsInspector } from "./ChatDetailsInspector.tsx";
import { ChatHeaderBar } from "./ChatHeaderBar.tsx";
import type { ChatMessageActions } from "./ChatMessageList.tsx";
import { ChatMessagesTimeline } from "./ChatMessagesTimeline.tsx";
import { ChatThreadDrawer } from "./ChatThreadDrawer.tsx";
import { LockedComposerBar } from "./LockedComposerBar.tsx";
import { IconButton } from "./ui/icon-button.tsx";

/** What a conversation needs from the app, the same wherever it is shown. */
export interface ConversationActions {
  readonly allowSend: boolean;
  readonly revision: number;
  readonly onSendChatMessage: (input: StageChatMessageInput) => Promise<boolean>;
  readonly onToggleReaction: (itemId: string, emoji: string) => void;
  readonly onOpenSearch: () => void;
  readonly onEnableSend: () => void;
}

interface ConversationPaneProps extends ConversationActions {
  readonly conversation: OpenConversation;
  /** Absent while none is picked. */
  readonly heading: ChatHeading | undefined;
  readonly hasConversations: boolean;
  /** Buttons at the end of the header. */
  readonly triage?: ReactNode;
  /** Stands above the message box. */
  readonly notice?: ReactNode;
  readonly messageBoxRef: RefObject<HTMLDivElement | null>;
  readonly onOpenChat: (chatId: string) => void;
  readonly onOpenSources?: (() => void) | undefined;
}

/** The picked thread, once its first message or any of its replies is there to show. */
function resolveOpenThread({ threadParentId, messages, threadMessages }: OpenConversation) {
  if (threadParentId === null) return undefined;
  const parentMessage = [...messages, ...threadMessages].find((msg) => msg.id === threadParentId);
  const replies = threadMessages.filter((msg) => msg.id !== threadParentId);
  return parentMessage === undefined && replies.length === 0
    ? undefined
    : { parentId: threadParentId, parentMessage, replies };
}

/**
 * The pane beside a conversation: a thread, or the details once asked for. Where it lies over the
 * conversation, going somewhere else closes the details, or they would hide what was picked.
 */
function useSidePane(props: ConversationPaneProps, conversationRef: RefObject<HTMLElement | null>) {
  const { heading, conversation } = props;
  const { channelId, focusedMessage } = conversation;
  const [wantsDetails, setWantsDetails] = useState(false);
  const [place, setPlace] = useState({ channelId, focusedMessage });
  const openThread = resolveOpenThread(conversation);
  const canShowDetails = openThread === undefined && heading !== undefined;
  const details = wantsDetails && canShowDetails ? conversation.details : null;
  const hasSidePane = details !== null || openThread !== undefined;
  const isCovered = useIsCovered(conversationRef, hasSidePane);
  if (place.channelId !== channelId || place.focusedMessage !== focusedMessage) {
    setPlace({ channelId, focusedMessage });
    if (isCovered) setWantsDetails(false);
  }
  return { openThread, details, setWantsDetails, hasSidePane, isCovered };
}

function ConversationHeader(props: {
  readonly view: ConversationPaneProps;
  readonly showsDetails: boolean;
  readonly onToggleDetails: () => void;
}) {
  const { heading, triage, conversation, onOpenSearch } = props.view;
  const isMuted = conversation.details?.notify.reach === "nothing";
  return (
    <ChatHeaderBar heading={heading} isMuted={isMuted}>
      {heading !== undefined && (
        <>
          <IconButton label="Search" shortcut="⌘K" onClick={onOpenSearch}>
            <Search size={17} strokeWidth={1.6} />
          </IconButton>
          <IconButton
            label="Details"
            isPressed={props.showsDetails}
            onClick={props.onToggleDetails}
          >
            <Info size={17} strokeWidth={1.6} />
          </IconButton>
        </>
      )}
      {triage}
    </ChatHeaderBar>
  );
}

/** A Teams or Slack conversation with its thread or details beside it, in Inbox and in Chats. */
export function ConversationPane(props: ConversationPaneProps) {
  const { conversation, heading, messageBoxRef } = props;
  const { details, selectThread } = conversation;
  const channelId = heading === undefined ? "" : conversation.channelId;
  const conversationRef = useRef<HTMLDivElement>(null);
  const pane = useSidePane(props, conversationRef);
  useOpenedConversation(channelId);
  const { spotlight, setLookedAt } = useChatSpotlight(conversation.messages, details?.notify.reach);
  const hasThreads = heading?.isDirectMessage === false || heading?.source === "slack";
  const actions: ChatMessageActions = {
    onOpenThread: hasThreads ? selectThread : undefined,
    onToggleReaction: props.onToggleReaction,
    onOpenChannel: props.onOpenChat,
  };
  const send = { allowSend: props.allowSend, onEnableSend: props.onEnableSend };

  return (
    <main className="airdust-sheet-canvas @container/chat relative flex min-w-0 overflow-hidden">
      <div
        ref={conversationRef}
        className={`@container flex min-w-0 flex-1 flex-col overflow-hidden ${pane.hasSidePane ? "@max-[700px]/chat:invisible" : ""}`}
      >
        <ConversationHeader
          view={props}
          showsDetails={pane.details !== null}
          onToggleDetails={() => {
            selectThread(null);
            pane.setWantsDetails(pane.details === null);
          }}
        />
        <ChatSpotlightContext value={spotlight}>
          <ChatMessagesTimeline
            channelId={channelId}
            revision={props.revision}
            isLoaded={details !== null}
            isOpened={conversation.isOpened}
            isCovered={pane.isCovered}
            messages={conversation.messages}
            readUpToMs={details?.readUpToMs}
            lastLooked={details?.lastLooked}
            focusedMessage={conversation.focusedMessage}
            actions={actions}
            hasConversations={props.hasConversations}
            hasOlderMessages={conversation.hasOlderMessages}
            onLoadOlder={conversation.loadOlderMessages}
            onOpenSources={props.onOpenSources}
          />
        </ChatSpotlightContext>
        {props.notice}
        {heading !== undefined && (
          <LockedComposerBar
            key={channelId}
            isChat
            draftKey={chatDraftKey(channelId)}
            inputRef={messageBoxRef}
            label={`Message ${heading.name}`}
            {...send}
            onSend={(text, _recipients, _files, sendId) =>
              props.onSendChatMessage({ sendId, channelId, ...toSentText(text, "plain") })
            }
          />
        )}
      </div>
      {pane.details !== null && (
        <ChatDetailsInspector
          key={channelId}
          details={pane.details}
          isDirectMessage={heading?.isDirectMessage === true}
          revision={props.revision}
          messageBoxRef={messageBoxRef}
          onOpenChat={props.onOpenChat}
          onShowMessage={conversation.showMessage}
          onLookAt={setLookedAt}
          onClose={() => pane.setWantsDetails(false)}
        />
      )}
      {pane.openThread !== undefined && (
        <ChatThreadDrawer
          key={pane.openThread.parentId}
          channelId={channelId}
          {...pane.openThread}
          {...send}
          isOpened={conversation.isOpened}
          takesFocus={conversation.isThreadPicked}
          focusedMessage={conversation.focusedMessage}
          notice={pane.isCovered ? props.notice : undefined}
          revision={props.revision}
          actions={actions}
          messageBoxRef={messageBoxRef}
          onSendReply={props.onSendChatMessage}
          onClose={() => selectThread(null)}
        />
      )}
    </main>
  );
}
