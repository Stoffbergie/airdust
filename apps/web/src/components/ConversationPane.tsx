import { type ReactNode, type RefObject, useRef, useState } from "react";

import { type ChatHeading, listOwnNames } from "../lib/chatHeading.ts";
import {
  ChatPersonContext,
  type ChatPersonContextValue,
  type PickedPerson,
  resolveSelfPersonId,
  useOwnLook,
} from "../lib/chatPersonContext.ts";
import { ChatSpotlightContext, useChatSpotlight } from "../lib/chatSpotlight.ts";
import type { MentionedGroup } from "../lib/useChatGroup.ts";
import { useOpenedConversation, useOpenThread } from "../lib/useConversationReading.ts";
import { findDmPartnerId, useDmPartner, useIsDmPartnerCurrent } from "../lib/useDmPartner.ts";
import { useCoverWatch } from "../lib/useIsCovered.ts";
import { useMessageActions } from "../lib/useMessageActions.ts";
import type { OpenConversation } from "../lib/useOpenChat.ts";
import { useSteady } from "../lib/useSteady.ts";
import type { StageChatMessageInput } from "../lib/workspaceChatActions.ts";
import type { FocusedChatMessage, NewChatPersonRef } from "../lib/workspaceTypes.ts";
import { ChatHeaderBar } from "./ChatHeaderBar.tsx";
import { ChatMessagesTimeline } from "./ChatMessagesTimeline.tsx";
import { ConversationMessageBox } from "./ConversationMessageBox.tsx";
import { ConversationSideContent } from "./ConversationSideContent.tsx";
import { IconButton } from "./ui/icon-button.tsx";
import { Icon } from "./ui/icon.tsx";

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
  /** Starts a chat with someone there is none with yet. Absent where that is not possible. */
  readonly onStartChat?: ((person: NewChatPersonRef) => void) | undefined;
  readonly onOpenCalendarEvent?: ((eventId: string) => void) | undefined;
}

export interface ConversationPaneProps extends ConversationActions {
  /** How often it was opened, where opening it again goes to its newest message. */
  readonly visitCount?: number | undefined;
  readonly conversation: OpenConversation;
  /** Absent while none is picked. */
  readonly heading: ChatHeading | undefined;
  /** Buttons at the end of the header. */
  readonly triage?: ReactNode;
  readonly messageBoxRef: RefObject<HTMLDivElement | null>;
  /** Goes up when its row in the list is clicked, also when it is open already. */
  readonly clickCount: number;
  readonly onOpenChat: (chatId: string) => void;
}

type WantedPane = "details" | MentionedGroup | PickedPerson | null;

/** What is beside a conversation. A thread goes before what was asked for. */
function resolveSidePane(
  { conversation, heading }: ConversationPaneProps,
  openThread: ReturnType<typeof useOpenThread>,
  wanted: WantedPane,
) {
  const shown = openThread === undefined && heading !== undefined ? wanted : null;
  if (shown === null || shown === "details") {
    return { group: null, person: null, details: shown === null ? null : conversation.details };
  }
  if ("personId" in shown) return { group: null, person: shown, details: null };
  return { group: shown, person: null, details: null };
}

/**
 * The pane beside a conversation: a thread, or the details, a person or a group once asked for.
 * Where it lies over the conversation, going somewhere else closes it, or it would hide what was
 * picked.
 */
function useSidePane(props: ConversationPaneProps, conversationRef: RefObject<HTMLElement | null>) {
  const { conversation, clickCount } = props;
  const { channelId, focusedMessage, isTimelineHidden: isCovered } = conversation;
  const [wanted, setWanted] = useState<WantedPane>(null);
  const [place, setPlace] = useState({ channelId, focusedMessage, clickCount });
  const openThread = useOpenThread(conversation);
  const { group, person, details } = resolveSidePane(props, openThread, wanted);
  const hasSidePane =
    [group, person, details].some((shown) => shown !== null) || openThread !== undefined;
  useCoverWatch(conversationRef, hasSidePane, conversation.setIsTimelineHidden);
  const isAtOtherMessage = focusedMessage !== null && place.focusedMessage !== focusedMessage;
  const hasMoved = place.channelId !== channelId || isAtOtherMessage;
  if (hasMoved || place.clickCount !== clickCount) {
    setPlace({ channelId, focusedMessage, clickCount });
    const hasLeftPicked = wanted !== "details" && place.channelId !== channelId;
    if (isCovered || hasLeftPicked) setWanted(null);
  }
  const show = (next: WantedPane) => {
    conversation.selectThread(null);
    setWanted(next);
  };
  return {
    openThread,
    group,
    person,
    details,
    show,
    close: () => setWanted(null),
    hasSidePane,
    isCovered,
  };
}

function ConversationHeader(props: {
  readonly view: ConversationPaneProps;
  readonly pane: ReturnType<typeof useSidePane>;
  readonly onToggleDetails: () => void;
}) {
  const { heading, triage, conversation, onOpenSearch } = props.view;
  const partner = useDmPartner(conversation, heading, props.view.revision);
  const isPartnerCurrent = useIsDmPartnerCurrent(conversation, heading, props.view.revision);
  const isMuted = conversation.details?.notify.reach === "nothing";
  return (
    <ChatHeaderBar
      heading={heading}
      page={conversation.channelId}
      partner={partner}
      isPartnerCurrent={isPartnerCurrent}
      isMuted={isMuted}
      onShowPerson={() => props.pane.show("details")}
    >
      {heading !== undefined && (
        <>
          <span className="inline-flex @max-[440px]:hidden">
            <IconButton label="Search" shortcut="⌘K" onClick={onOpenSearch}>
              <Icon name="search" />
            </IconButton>
          </span>
          <span
            className={`inline-flex ${props.pane.openThread !== undefined ? "@max-[380px]:hidden" : ""}`}
          >
            <IconButton
              label="Details"
              isPressed={props.pane.details !== null}
              onClick={props.onToggleDetails}
            >
              <Icon name="info" filled={props.pane.details !== null} />
            </IconButton>
          </span>
        </>
      )}
      {triage}
    </ChatHeaderBar>
  );
}

/** A Teams, Slack or WhatsApp conversation with its thread or details beside it. */
export function ConversationPane(props: ConversationPaneProps) {
  const { conversation, heading } = props;
  const { details } = conversation;
  const channelId = heading === undefined ? "" : conversation.channelId;
  const conversationRef = useRef<HTMLDivElement>(null);
  const pane = useSidePane(props, conversationRef);
  useOpenedConversation(channelId);
  const selfPersonId = resolveSelfPersonId(heading?.accountId);
  const self = useOwnLook(heading?.accountId ?? "", details);
  const { spotlight, setLookedAt } = useChatSpotlight(conversation.messages, details?.notify.reach);
  const actions = useMessageActions(props, channelId, conversationRef);
  const personContext = useSteady<ChatPersonContextValue>({
    channelId,
    accountId: heading?.accountId,
    selfPersonId,
    revision: props.revision,
    onOpenChat: props.onOpenChat,
    ownNames: heading && listOwnNames(heading),
    onShowPeople: (who) => pane.show(who === "everyone here" ? "details" : who),
    onShowPerson: (person) => {
      const isPartner = person.personId === findDmPartnerId(conversation, heading);
      pane.show(isPartner ? "details" : person);
    },
    onStartChat: props.onStartChat,
    onOpenCalendarEvent: props.onOpenCalendarEvent,
  });

  return (
    <ChatPersonContext value={personContext}>
      <main className="airdust-sheet-canvas @container/chat relative flex min-w-0 overflow-hidden">
        <div
          ref={conversationRef}
          className={`@container flex min-w-0 flex-1 flex-col overflow-hidden ${pane.hasSidePane ? "@max-[700px]/chat:invisible" : ""}`}
        >
          <ConversationHeader
            view={props}
            pane={pane}
            onToggleDetails={() => pane.show(pane.details === null ? "details" : null)}
          />
          <ChatSpotlightContext value={spotlight}>
            <ChatMessagesTimeline
              channelId={channelId}
              visitCount={props.visitCount}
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
              hasOlderMessages={conversation.hasOlderMessages}
              onLoadOlder={conversation.loadOlderMessages}
            />
          </ChatSpotlightContext>
          {heading !== undefined && (
            <ConversationMessageBox key={channelId} view={props} heading={heading} self={self} />
          )}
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
