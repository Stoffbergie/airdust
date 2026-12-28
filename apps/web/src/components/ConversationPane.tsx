import { Info, Search } from "lucide-react";
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";

import { chatDraftKey } from "../lib/chatDelivery.ts";
import type { ChatHeading } from "../lib/chatHeading.ts";
import {
  ChatPersonContext,
  type OwnLook,
  resolveSelfPersonId,
  useOwnLook,
} from "../lib/chatPersonContext.ts";
import { ChatSpotlightContext, useChatSpotlight } from "../lib/chatSpotlight.ts";
import { prefetchChatPerson } from "../lib/useChatPerson.ts";
import { useOpenedConversation } from "../lib/useConversationReading.ts";
import { isConversationCovered, useCoverWatch } from "../lib/useIsCovered.ts";
import type { OpenConversation } from "../lib/useOpenChat.ts";
import type { StageChatMessageInput } from "../lib/workspaceChatActions.ts";
import type { FocusedChatMessage } from "../lib/workspaceTypes.ts";
import { ChatDetailsInspector } from "./ChatDetailsInspector.tsx";
import { ChatHeaderBar } from "./ChatHeaderBar.tsx";
import { ChatMessageBox } from "./ChatMessageBox.tsx";
import type { ChatMessageActions } from "./ChatMessageList.tsx";
import { ChatMessagesTimeline } from "./ChatMessagesTimeline.tsx";
import { ChatThreadDrawer } from "./ChatThreadDrawer.tsx";
import { IconButton } from "./ui/icon-button.tsx";
import { WhatsAppMessageBox } from "./WhatsAppMessageBox.tsx";

/** What a conversation needs from the app, the same wherever it is shown. */
export interface ConversationActions {
  readonly allowSend: boolean;
  readonly revision: number;
  readonly onSendChatMessage: (input: StageChatMessageInput) => Promise<boolean>;
  readonly onToggleReaction: (itemId: string, emoji: string) => void;
  readonly onOpenSearch: () => void;
  readonly onEnableSend: () => void;
  /** Goes to a message of another conversation. */
  readonly onOpenMessage: (channelId: string, message: FocusedChatMessage) => void;
  readonly onOpenCalendarEvent?: ((eventId: string) => void) | undefined;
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
  /** Goes up when its row in the list is clicked, also when it is open already. */
  readonly clickCount: number;
  readonly paneRef?: RefObject<HTMLElement | null>;
  readonly onOpenChat: (chatId: string) => void;
  readonly onOpenSources?: (() => void) | undefined;
}

/** The picked thread, once some of it is there to show or reading it failed. */
function resolveOpenThread(conversation: OpenConversation) {
  const { threadParentId, messages, threadMessages, loading } = conversation;
  if (threadParentId === null) return undefined;
  const parentMessage = [...messages, ...threadMessages].find((msg) => msg.id === threadParentId);
  const replies = threadMessages.filter((msg) => msg.id !== threadParentId);
  return parentMessage === undefined && replies.length === 0 && !loading.hasThreadFailed
    ? undefined
    : { parentId: threadParentId, parentMessage, replies };
}

/**
 * The pane beside a conversation: a thread, or the details once asked for. Where it lies over the
 * conversation, going somewhere else closes the details, or they would hide what was picked.
 */
function useSidePane(props: ConversationPaneProps, conversationRef: RefObject<HTMLElement | null>) {
  const { heading, conversation, clickCount } = props;
  const { channelId, focusedMessage, isTimelineHidden: isCovered } = conversation;
  const [wantsDetails, setWantsDetails] = useState(false);
  const [place, setPlace] = useState({ channelId, focusedMessage, clickCount });
  const openThread = resolveOpenThread(conversation);
  const canShowDetails = openThread === undefined && heading !== undefined;
  const details = wantsDetails && canShowDetails ? conversation.details : null;
  const hasSidePane = details !== null || openThread !== undefined;
  useCoverWatch(conversationRef, hasSidePane, conversation.setIsTimelineHidden);
  const hasMoved = place.channelId !== channelId || place.focusedMessage !== focusedMessage;
  if (hasMoved || place.clickCount !== clickCount) {
    setPlace({ channelId, focusedMessage, clickCount });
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

function ConversationSideContent(props: {
  readonly view: ConversationPaneProps;
  readonly channelId: string;
  readonly pane: ReturnType<typeof useSidePane>;
  readonly actions: ChatMessageActions;
  readonly self: OwnLook;
  readonly onLookAt: ReturnType<typeof useChatSpotlight>["setLookedAt"];
}) {
  const { view, channelId, pane, actions } = props;
  const { conversation, heading, messageBoxRef } = view;
  if (pane.details !== null) {
    return (
      <ChatDetailsInspector
        key={channelId}
        details={pane.details}
        isOneToOne={heading?.isDirectMessage === true && heading.face?.isGroup !== true}
        revision={view.revision}
        messageBoxRef={messageBoxRef}
        onOpenChat={view.onOpenChat}
        onShowMessage={conversation.showMessage}
        onLookAt={props.onLookAt}
        onClose={() => pane.setWantsDetails(false)}
      />
    );
  }
  if (pane.openThread === undefined) return null;
  const { parentMessage } = pane.openThread;
  const isThreadedByQuotes = heading?.isDirectMessage === true && heading.source === "teams";
  const canQuoteStart = parentMessage !== undefined && parentMessage.isDeleted !== true;
  return (
    <ChatThreadDrawer
      key={pane.openThread.parentId}
      channelId={channelId}
      accountId={heading?.accountId}
      {...pane.openThread}
      self={props.self}
      askedAtMs={conversation.threadAskedAtMs}
      allowSend={view.allowSend}
      canReply={!isThreadedByQuotes || canQuoteStart}
      onEnableSend={view.onEnableSend}
      loading={conversation.loading}
      isOpened={conversation.isOpened}
      focusCount={conversation.isThreadPicked ? view.clickCount + 1 : view.clickCount}
      focusedMessage={conversation.focusedMessage}
      notice={pane.isCovered ? view.notice : undefined}
      revision={view.revision}
      actions={actions}
      messageBoxRef={messageBoxRef}
      onSendReply={view.onSendChatMessage}
      onClose={() => conversation.selectThread(null)}
    />
  );
}

/** Where a message is written. One for WhatsApp is finished and sent in WhatsApp itself. */
function ConversationMessageBox({ view }: { readonly view: ConversationPaneProps }) {
  const { heading, conversation } = view;
  if (heading === undefined) return null;
  const { channelId } = conversation;
  const box = {
    channelId,
    messages: conversation.messages,
    boxRef: view.messageBoxRef,
    accountId: heading.accountId,
    label: `Message ${heading.name}`,
  };
  if (heading.source === "whatsapp") {
    return <WhatsAppMessageBox key={channelId} {...box} personId={heading.face?.email} />;
  }
  return (
    <ChatMessageBox
      key={channelId}
      {...box}
      allowSend={view.allowSend}
      onEnableSend={view.onEnableSend}
      onSend={view.onSendChatMessage}
    />
  );
}

function usePrefetchDmPartner(
  channelId: string,
  heading: ConversationPaneProps["heading"],
  conversation: ConversationPaneProps["conversation"],
  revision: number,
): void {
  const dmPartnerId =
    heading?.isDirectMessage === true
      ? (conversation.messages.find((msg) => !msg.isSelf && msg.authorId !== undefined)?.authorId ??
        conversation.details?.recentWriters.find((person) => !person.isSelf)?.id)
      : undefined;
  useEffect(() => {
    if (channelId.length === 0 || dmPartnerId === undefined) return;
    prefetchChatPerson(channelId, dmPartnerId, revision);
  }, [channelId, dmPartnerId, revision]);
}

/** A Teams or Slack conversation with its thread or details beside it, in Inbox and in Chats. */
export function ConversationPane(props: ConversationPaneProps) {
  const { conversation, heading } = props;
  const { details, selectThread } = conversation;
  const channelId = heading === undefined ? "" : conversation.channelId;
  const conversationRef = useRef<HTMLDivElement>(null);
  const pane = useSidePane(props, conversationRef);
  useOpenedConversation(channelId);
  const selfPersonId = resolveSelfPersonId(heading?.accountId);
  const self = useOwnLook(heading?.accountId ?? "", details);
  usePrefetchDmPartner(channelId, heading, conversation, props.revision);
  const { spotlight, setLookedAt } = useChatSpotlight(conversation.messages, details?.notify.reach);
  const isWhatsApp = heading?.source === "whatsapp";
  const actions: ChatMessageActions = {
    onOpenThread: isWhatsApp ? undefined : selectThread,
    onToggleReaction: isWhatsApp ? undefined : props.onToggleReaction,
    onOpenChannel: props.onOpenChat,
    onOpenQuoted: (quoted, isClick) =>
      conversation.openQuoted(quoted, {
        isClick,
        showElsewhere: props.onOpenMessage,
        isCovered: () => isConversationCovered(conversationRef.current),
      }),
    allowSend: props.allowSend,
    boxKey: chatDraftKey(channelId),
  };

  return (
    <ChatPersonContext
      value={{
        channelId,
        accountId: heading?.accountId,
        selfPersonId,
        revision: props.revision,
        onOpenChat: props.onOpenChat,
        onOpenCalendarEvent: props.onOpenCalendarEvent,
      }}
    >
      <main
        ref={props.paneRef}
        className="airdust-sheet-canvas @container/chat relative flex min-w-0 overflow-hidden"
      >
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
              loading={conversation.loading}
              isOpened={conversation.isOpened}
              isCovered={pane.isCovered}
              messages={conversation.messages}
              self={self}
              askedAtMs={conversation.askedAtMs}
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
          <ConversationMessageBox view={props} />
        </div>
        <ConversationSideContent
          self={self}
          view={props}
          channelId={channelId}
          pane={pane}
          actions={actions}
          onLookAt={setLookedAt}
        />
      </main>
    </ChatPersonContext>
  );
}
