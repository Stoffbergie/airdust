import type { ReactNode } from "react";

import type { ShownCalendars } from "../lib/calendarColors.ts";
import { opensChat } from "../lib/chatDrafts.ts";
import type { ApproveDraftInput, DraftApproval, DraftPatch } from "../lib/draftActions.ts";
import { toSentText } from "../lib/draftText.ts";
import { isPutAway } from "../lib/inboxItems.ts";
import type { InboxLines } from "../lib/look.ts";
import type { ChosenFolder } from "../lib/moveFolders.ts";
import type { NoteSharing } from "../lib/notes/noteSharing.ts";
import { showNewerFirst } from "../lib/showNewerFirst.ts";
import type { ChatFinderSource } from "../lib/useChatFinder.ts";
import { useInboxChatFocus } from "../lib/useInboxChatFocus.ts";
import { useInboxShortcuts } from "../lib/useInboxShortcuts.ts";
import type { OpenConversation } from "../lib/useOpenChat.ts";
import type { OpenedMention } from "../lib/useOpenInboxThread.ts";
import type { StageMailReplyInput } from "../lib/workspaceActions.ts";
import type { SelectedKnowledgeItem } from "../lib/workspaceSlices.ts";
import type {
  AgentDraftDetailView,
  ChatChannel,
  ContactSuggestionView,
  DirectMessageThread,
  InboxItem,
  JumpTo,
  MailThreadDetail,
  RsvpHorizonView,
  RsvpStatus,
} from "../lib/workspaceTypes.ts";
import { AgentDraftPane } from "./AgentDraftPane.tsx";
import type { ConversationActions } from "./ConversationPane.tsx";
import { InboxChatPane } from "./InboxChatPane.tsx";
import type { OpenMailFolder } from "./InboxFeedEmpty.tsx";
import { InboxFeedPane } from "./InboxFeedPane.tsx";
import type { InboxZeroFacts } from "./InboxZeroPane.tsx";
import { KnowledgeDetailPane } from "./KnowledgeDetailPane.tsx";
import { MailDetailPane } from "./MailDetailPane.tsx";
import type { AskActions } from "./MeetingDayLine.tsx";
import { MeetingPane } from "./MeetingPane.tsx";
import { NothingSelectedPane } from "./NothingSelectedPane.tsx";
import type { OpenedReminder } from "./RemindersSection.tsx";

interface InboxWorkspaceViewProps {
  readonly meetingsNow: ReactNode;
  readonly mailClosedNote: ReactNode;
  /** A chat that was opened from elsewhere, in place of what is selected in the list. */
  readonly openedChat: ReactNode;
  readonly folderLabel: string | null;
  readonly calendars: ShownCalendars;
  readonly items: ReadonlyArray<InboxItem>;
  readonly listKey: string;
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
  readonly conversation: OpenConversation;
  readonly conversationActions: ConversationActions;
  readonly revision: number;
  readonly isLive: boolean;
  readonly zeroFacts: InboxZeroFacts;
  readonly allowSend: boolean;
  readonly allowCalendarChanges: boolean;
  readonly isOffline: boolean;
  readonly hasMoreMailAccounts: boolean;
  readonly shortcutsDisabled?: boolean | undefined;
  readonly lines: InboxLines;
  readonly accountFilter?: string | null | undefined;
  readonly rsvpById: Readonly<Record<string, RsvpStatus>>;
  readonly onClearFilter?: (() => void) | undefined;
  readonly onSelectItem: (id: string, options: { readonly markRead: boolean }) => void;
  readonly onSettle: (id: string) => void;
  readonly onRestoreToInbox: (id: string) => void;
  readonly onArchive: (id: string) => void;
  readonly onDelete: (id: string) => void;
  readonly onDiscardDraft: (id: string) => void;
  readonly onApproveDraft: (input: ApproveDraftInput) => Promise<DraftApproval>;
  readonly onUpdateDraft: (patch: DraftPatch) => Promise<boolean>;
  readonly onToggleFlag: (id: string) => void;
  readonly onSetUnread: (id: string, unread: boolean) => Promise<boolean>;
  readonly onMoveToFolder: (id: string, folder: ChosenFolder) => void;
  readonly onChangeRsvp: (inviteId: string, status: RsvpStatus) => void;
  readonly contacts: ReadonlyArray<ContactSuggestionView>;
  readonly askActions: AskActions;
  readonly onSendMailReply: (input: StageMailReplyInput) => Promise<boolean>;
  readonly chatFinder?: ChatFinderSource | undefined;
  readonly onOpenSearch: () => void;
  readonly onOpenCompose: () => void;
  readonly onOpenSnooze: () => void;
  readonly onForwardMail: (inboxId: string, itemId?: string) => void;
  readonly onOpenSnoozeFor: (id: string) => void;
  readonly onCancelOutbox: (outboxId: string, inboxId: string) => void;
  readonly onSendHeldMail: (outboxId: string, inboxId: string) => void;
  readonly onEditHeldMail: (outboxId: string, inboxId: string) => void;
  readonly onEnableSend: () => void;
  readonly onOpenChannel: (channelId: string, threadParentId?: string) => void;
  readonly onOpenCalendar: (eventId?: string) => void;
  readonly onAnswerInCalendar: (eventId: string) => Promise<void>;
  readonly onNavigateCitation: JumpTo;
  /** Shows a note in place of the open one, also behind a window. */
  readonly onOpenNote: (noteId: string) => void;
  readonly onMailNote: NoteSharing["onSendAsMail"];
  readonly noteReminders: NoteSharing["reminders"];
  readonly accounts: NoteSharing["accounts"];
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
        onSendHeldMail: props.onSendHeldMail,
        onEditHeldMail: props.onEditHeldMail,
        onEnableSend: props.onEnableSend,
      }}
      shortcutsDisabled={props.shortcutsDisabled}
      isSettledOrSnoozed={isPutAway(item)}
      onSettle={props.onSettle}
      onRestoreToInbox={props.onRestoreToInbox}
      onArchive={props.onArchive}
      filing={props}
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

function ActiveInboxDetailPane(
  props: InboxWorkspaceViewProps & {
    readonly chatFocus: ReturnType<typeof useInboxChatFocus>;
  },
) {
  const { selectedItem, selectedKnowledgeItem = null } = props;
  if (selectedKnowledgeItem !== null) {
    if (selectedKnowledgeItem.kind === "reminder") {
      return props.renderReminder({ reminder: selectedKnowledgeItem.reminder });
    }
    return (
      <KnowledgeDetailPane
        item={selectedKnowledgeItem}
        revision={props.revision}
        onOpenNote={props.onOpenNote}
        onJumpTo={props.onNavigateCitation}
        sharing={{
          allowSend: props.allowSend,
          accounts: props.accounts,
          channels: props.channels,
          directMessages: props.directMessages,
          onSendToChat: props.conversationActions.onSendChatMessage,
          onSendAsMail: props.onMailNote,
          reminders: props.noteReminders,
        }}
      />
    );
  }
  if (selectedItem === null) return <NothingSelectedPane {...props} />;
  if (selectedItem.kind === "mail") {
    return <InboxMailPane {...props} item={selectedItem} />;
  }
  if (opensChat(selectedItem)) {
    return (
      <InboxChatPane
        item={selectedItem}
        channels={props.channels}
        directMessages={props.directMessages}
        conversation={props.conversation}
        conversationActions={props.conversationActions}
        triage={props}
        messageBoxRef={props.chatFocus.chatBoxRef}
        clickCount={props.chatFocus.clickCount}
        onOpenChat={props.onOpenChannel}
      />
    );
  }
  if (selectedItem.kind === "calendar") {
    return (
      <MeetingPane
        item={selectedItem}
        calendars={props.calendars}
        revision={props.revision}
        isLive={props.isLive}
        allowSend={props.allowSend}
        allowCalendarChanges={props.allowCalendarChanges}
        horizon={props.rsvpHorizon}
        onRetry={props.onRetryMailDetail}
        fixedNowMs={props.fixedNowMs}
        rsvpStatus={props.rsvpById[selectedItem.id] ?? "pending"}
        onChangeRsvp={(status) => props.onChangeRsvp(selectedItem.id, status)}
        askActions={props.askActions}
        onSettle={props.onSettle}
        onRestoreToInbox={props.onRestoreToInbox}
        onOpenSnooze={props.onOpenSnooze}
        onToggleFlag={props.onToggleFlag}
        onOpenCalendar={() => props.onOpenCalendar(props.rsvpHorizon?.eventId)}
        onAnswerInCalendar={props.onAnswerInCalendar}
        onJumpTo={props.onNavigateCitation}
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
        allowSend={props.allowSend}
        fixedNowMs={props.fixedNowMs}
        onEnableSend={props.onEnableSend}
        onUpdateDraft={props.onUpdateDraft}
        onDiscard={props.onDiscardDraft}
        onApproveDraft={props.onApproveDraft}
        onNavigateCitation={props.onNavigateCitation}
      />
    );
  }
  return props.renderReminder({ inboxItem: selectedItem });
}

/** Unified Inbox two-pane view wiring live mail, chat, calendar RSVP, and agent drafts. */
export function InboxWorkspaceView(props: InboxWorkspaceViewProps) {
  const { selectedItem, openedMention } = props;
  const openThreadId = props.conversation.threadParentId;
  const chatFocus = useInboxChatFocus({ ...props, openThreadId });
  const { pickItem } = chatFocus;
  const openItemProps =
    selectedItem !== null && openedMention.hasNewer
      ? { ...props, ...showNewerFirst(() => pickItem(selectedItem.id, { markRead: false })) }
      : props;
  useInboxShortcuts({
    ...openItemProps,
    onSelectItem: pickItem,
    enabled: props.shortcutsDisabled !== true,
  });
  return (
    <>
      <InboxFeedPane
        calendars={props.calendars}
        revision={props.conversationActions.revision}
        title={props.folderLabel ?? (props.accountFilter === null ? "Chats" : "Inbox")}
        lines={props.lines}
        items={props.items}
        listKey={props.listKey}
        shortcutsDisabled={props.shortcutsDisabled}
        folder={props.mailFolder}
        meetingsNow={props.meetingsNow}
        mailClosedNote={props.mailClosedNote}
        readingFirstTime={props.zeroFacts.readingFirstTime}
        selectedId={selectedItem?.id ?? null}
        rsvpById={props.rsvpById}
        accountFilterLabel={props.accountFilter}
        onClearFilter={props.onClearFilter}
        onSelectItem={pickItem}
        onClickSelected={
          props.openedChat === null
            ? chatFocus.clickSelected
            : (id) => pickItem(id, { markRead: true })
        }
        onSettle={props.onSettle}
        onRestoreToInbox={props.onRestoreToInbox}
        onArchive={props.onArchive}
        onDelete={props.onDelete}
        onToggleFlag={props.onToggleFlag}
        onSetUnread={props.onSetUnread}
        onOpenSnoozeFor={props.onOpenSnoozeFor}
        chatFinder={props.chatFinder}
        onOpenSearch={props.onOpenSearch}
        onOpenCompose={props.onOpenCompose}
      />
      {props.openedChat ?? <ActiveInboxDetailPane {...openItemProps} chatFocus={chatFocus} />}
    </>
  );
}
