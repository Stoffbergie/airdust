import type { ReactNode } from "react";

import type { ShownCalendars } from "../lib/calendarColors.ts";
import { findChatHeading } from "../lib/chatHeading.ts";
import { toSentText } from "../lib/draftText.ts";
import { isPutAway } from "../lib/inboxItems.ts";
import { showNewerFirst } from "../lib/showNewerFirst.ts";
import { useInboxShortcuts } from "../lib/useInboxShortcuts.ts";
import type { OpenedMention } from "../lib/useOpenInboxThread.ts";
import type { StageMailReplyInput } from "../lib/workspaceActions.ts";
import type { StageChatMessageInput } from "../lib/workspaceChatActions.ts";
import type { SelectedKnowledgeItem } from "../lib/workspaceSlices.ts";
import type {
  AgentDraftDetailView,
  ChatChannel,
  ChatEntry,
  ContactSuggestionView,
  DirectMessageThread,
  InboxItem,
  MailThreadDetail,
  NavSection,
  RsvpHorizonView,
  RsvpStatus,
} from "../lib/workspaceTypes.ts";
import { AgentDraftPane } from "./AgentDraftPane.tsx";
import { InboxChatPane } from "./InboxChatPane.tsx";
import type { OpenMailFolder } from "./InboxFeedEmpty.tsx";
import { InboxFeedPane } from "./InboxFeedPane.tsx";
import { InboxZeroPane, type NextUpcomingEvent } from "./InboxZeroPane.tsx";
import { KnowledgeDetailPane } from "./KnowledgeDetailPane.tsx";
import { MailDetailPane } from "./MailDetailPane.tsx";
import type { AskActions } from "./MeetingDayLine.tsx";
import { MeetingPane } from "./MeetingPane.tsx";
import type { OpenedReminder } from "./RemindersSection.tsx";

interface InboxWorkspaceViewProps {
  readonly folderLabel: string | null;
  readonly calendars: ShownCalendars;
  readonly items: ReadonlyArray<InboxItem>;
  readonly selectedItem: InboxItem | null;
  readonly openedMention: OpenedMention;
  readonly renderReminder: (opened: OpenedReminder) => ReactNode;
  readonly selectedKnowledgeItem?: SelectedKnowledgeItem | undefined;
  readonly mailFolder?: OpenMailFolder | undefined;
  readonly mailDetail: MailThreadDetail | null;
  readonly openedMessageId: string | null;
  readonly pickCount: number;
  readonly onRetryMailDetail?: (() => void) | undefined;
  readonly rsvpHorizon: RsvpHorizonView | null;
  /** The moment the sample data stands still at. */
  readonly fixedNowMs?: number | undefined;
  readonly drafts: ReadonlyArray<AgentDraftDetailView>;
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly directMessages: ReadonlyArray<DirectMessageThread>;
  readonly chatMessages: ReadonlyArray<ChatEntry>;
  readonly revision: number;
  readonly hasAccounts?: boolean | undefined;
  readonly readingFirstTime: boolean;
  readonly nextUpcomingEvent?: NextUpcomingEvent;
  readonly allowSend: boolean;
  readonly isOffline: boolean;
  readonly hasMoreMailAccounts: boolean;
  readonly shortcutsDisabled?: boolean | undefined;
  readonly accountFilter?: string | null | undefined;
  readonly rsvpById: Readonly<Record<string, RsvpStatus>>;
  readonly onClearFilter?: (() => void) | undefined;
  readonly onSelectItem: (id: string, options: { readonly markRead: boolean }) => void;
  readonly onSettle: (id: string) => void;
  readonly onRestoreToInbox: (id: string) => void;
  readonly onArchive: (id: string) => void;
  readonly onDelete: (id: string) => void;
  readonly onApproveDraft: (id: string, shownText: string) => Promise<boolean>;
  readonly onUpdateDraft: (patch: {
    readonly inboxId: string;
    readonly closingText?: string | undefined;
    readonly toggleClaimId?: string | undefined;
    readonly removeToEmail?: string | undefined;
    readonly addToRecipient?: { readonly name: string; readonly email: string } | undefined;
  }) => Promise<boolean>;
  readonly onToggleFlag: (id: string) => void;
  readonly onSetUnread: (id: string, unread: boolean) => Promise<boolean>;
  readonly onChangeRsvp: (inviteId: string, status: RsvpStatus) => void;
  readonly onAskOrganizer: AskActions["onAsk"];
  readonly onTakeBackAsk: AskActions["onTakeBackAsk"];
  readonly contacts: ReadonlyArray<ContactSuggestionView>;
  readonly onSendMailReply: (input: StageMailReplyInput) => Promise<boolean>;
  readonly onToggleReaction: (messageId: string, emoji: string) => void;
  readonly onSendChatMessage: (input: StageChatMessageInput) => Promise<boolean>;
  readonly onOpenSearch: () => void;
  readonly onOpenCompose: () => void;
  readonly onOpenSnooze: () => void;
  readonly onForwardMail: (inboxId: string, itemId?: string) => void;
  readonly onOpenSnoozeFor: (id: string) => void;
  readonly onCancelOutbox: (outboxId: string, inboxId: string) => void;
  readonly onSendMailNow: (outboxId: string, inboxId: string) => void;
  readonly onSendHeldMail: (outboxId: string, inboxId: string) => void;
  readonly onEditHeldMail: (outboxId: string, inboxId: string) => void;
  readonly onEnableSend: () => void;
  readonly onOpenSources?: (() => void) | undefined;
  readonly onOpenChannel: (channelId: string, threadParentId?: string) => void;
  readonly onOpenCalendar: (eventId?: string) => void;
  readonly onAnswerInCalendar: (eventId: string) => Promise<void>;
  readonly onNavigateCitation: (section: NavSection, inboxId?: string, channelId?: string) => void;
}

function InboxMailPane(props: InboxWorkspaceViewProps & { readonly item: InboxItem }) {
  const { item } = props;
  return (
    <MailDetailPane
      item={item}
      detail={props.mailDetail}
      openedMessageId={props.openedMessageId}
      pickCount={props.pickCount}
      onRetryLoad={props.onRetryMailDetail}
      replyActions={{
        allowSend: props.allowSend,
        isOffline: props.isOffline,
        hasMoreAccounts: props.hasMoreMailAccounts,
        contacts: props.contacts,
        onCancelOutbox: props.onCancelOutbox,
        onSendNow: props.onSendMailNow,
        onSendHeldMail: props.onSendHeldMail,
        onEditHeldMail: props.onEditHeldMail,
        onEnableSend: props.onEnableSend,
      }}
      shortcutsDisabled={props.shortcutsDisabled}
      isSettledOrSnoozed={isPutAway(item)}
      onSettle={props.onSettle}
      onRestoreToInbox={props.onRestoreToInbox}
      onArchive={props.onArchive}
      onDelete={props.onDelete}
      onToggleFlag={props.onToggleFlag}
      onForward={props.onForwardMail}
      onOpenSnooze={props.onOpenSnooze}
      onSendReply={(text, target) =>
        props.onSendMailReply({
          inboxId: item.id,
          ...toSentText(text, "markdown"),
          ...target,
        })
      }
    />
  );
}

function NothingSelectedPane(props: InboxWorkspaceViewProps) {
  if (props.mailFolder !== undefined && props.mailFolder.status !== "ready") {
    return <main className="airdust-sheet-canvas" />;
  }
  return (
    <InboxZeroPane
      accountFilter={props.accountFilter}
      folderLabel={props.folderLabel}
      hasAccounts={props.hasAccounts}
      readingFirstTime={props.readingFirstTime}
      nextUpcomingEvent={props.nextUpcomingEvent}
      onClearFilter={props.onClearFilter}
      onOpenSources={props.onOpenSources}
    />
  );
}

function ActiveInboxDetailPane(props: InboxWorkspaceViewProps) {
  const { selectedItem, selectedKnowledgeItem = null } = props;
  if (selectedKnowledgeItem !== null) {
    return (
      <KnowledgeDetailPane
        item={selectedKnowledgeItem}
        revision={props.revision}
        renderReminder={props.renderReminder}
      />
    );
  }
  if (selectedItem === null) return <NothingSelectedPane {...props} />;
  if (selectedItem.kind === "mail") {
    return <InboxMailPane {...props} item={selectedItem} />;
  }
  if (selectedItem.kind === "channel") {
    const channelId = selectedItem.channelId ?? selectedItem.sender;
    return (
      <InboxChatPane
        item={selectedItem}
        listedHeading={findChatHeading(props, channelId)}
        openedMention={props.openedMention}
        onShowNewerMention={() => props.onSelectItem(selectedItem.id, { markRead: true })}
        messages={props.chatMessages}
        revision={props.revision}
        allowSend={props.allowSend}
        onSettle={props.onSettle}
        onRestoreToInbox={props.onRestoreToInbox}
        onOpenSnooze={props.onOpenSnooze}
        onEnableSend={props.onEnableSend}
        onOpenChannelStream={props.onOpenChannel}
        onToggleReaction={props.onToggleReaction}
        onSendMessage={(text, sendId) =>
          props.onSendChatMessage({
            sendId,
            channelId,
            parentId: selectedItem.threadParentId,
            ...toSentText(text, "plain"),
          })
        }
      />
    );
  }
  if (selectedItem.kind === "calendar") {
    return (
      <MeetingPane
        item={selectedItem}
        calendars={props.calendars}
        horizon={props.rsvpHorizon}
        onRetry={props.onRetryMailDetail}
        fixedNowMs={props.fixedNowMs}
        rsvpStatus={props.rsvpById[selectedItem.id] ?? "pending"}
        onChangeRsvp={(status) => props.onChangeRsvp(selectedItem.id, status)}
        askActions={{
          allowSend: props.allowSend,
          onAsk: props.onAskOrganizer,
          onTakeBackAsk: props.onTakeBackAsk,
        }}
        onSettle={props.onSettle}
        onRestoreToInbox={props.onRestoreToInbox}
        onOpenSnooze={props.onOpenSnooze}
        onToggleFlag={props.onToggleFlag}
        onOpenCalendar={() => props.onOpenCalendar(props.rsvpHorizon?.eventId)}
        onAnswerInCalendar={props.onAnswerInCalendar}
      />
    );
  }
  if (selectedItem.kind === "agent") {
    const draft = props.drafts.find((waiting) => waiting.inboxId === selectedItem.id);
    return (
      <AgentDraftPane
        key={`${selectedItem.id}:${draft === undefined ? "approved" : "waiting"}`}
        item={selectedItem}
        draft={draft}
        onUpdateDraft={props.onUpdateDraft}
        onDiscard={props.onDelete}
        onApproveDraft={props.onApproveDraft}
        onNavigateCitation={props.onNavigateCitation}
      />
    );
  }
  return props.renderReminder({ inboxItem: selectedItem });
}

/** Unified Inbox two-pane view wiring live mail, chat, calendar RSVP, and agent drafts. */
export function InboxWorkspaceView(props: InboxWorkspaceViewProps) {
  const { selectedItem, openedMention, onSelectItem } = props;
  const openItemProps =
    selectedItem !== null && openedMention.hasNewer
      ? { ...props, ...showNewerFirst(() => onSelectItem(selectedItem.id, { markRead: false })) }
      : props;
  useInboxShortcuts({ ...openItemProps, enabled: props.shortcutsDisabled !== true });
  return (
    <>
      <InboxFeedPane
        calendars={props.calendars}
        revision={props.revision}
        title={props.folderLabel ?? "Inbox"}
        items={props.items}
        folder={props.mailFolder}
        readingFirstTime={props.readingFirstTime}
        selectedId={props.selectedItem?.id ?? null}
        rsvpById={props.rsvpById}
        accountFilterLabel={props.accountFilter}
        onClearFilter={props.onClearFilter}
        onSelectItem={props.onSelectItem}
        onSettle={props.onSettle}
        onRestoreToInbox={props.onRestoreToInbox}
        onArchive={props.onArchive}
        onDelete={props.onDelete}
        onToggleFlag={props.onToggleFlag}
        onSetUnread={props.onSetUnread}
        onOpenSnoozeFor={props.onOpenSnoozeFor}
        onOpenSearch={props.onOpenSearch}
        onOpenCompose={props.onOpenCompose}
      />
      <ActiveInboxDetailPane {...openItemProps} />
    </>
  );
}
