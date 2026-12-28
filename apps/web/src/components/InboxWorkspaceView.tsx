import type { ReactNode } from "react";

import type { ShownCalendars } from "../lib/calendarColors.ts";
import { useInboxCover } from "../lib/dismissMenus.ts";
import type { ApproveDraftInput, DraftPatch } from "../lib/draftActions.ts";
import { toSentText } from "../lib/draftText.ts";
import { isPutAway } from "../lib/inboxItems.ts";
import type { InboxLines } from "../lib/look.ts";
import type { ChosenFolder } from "../lib/moveFolders.ts";
import type { NoteSharing } from "../lib/notes/noteSharing.ts";
import { showNewerFirst } from "../lib/showNewerFirst.ts";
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
  readonly onApproveDraft: (input: ApproveDraftInput) => Promise<boolean>;
  readonly onUpdateDraft: (patch: DraftPatch) => Promise<boolean>;
  readonly onToggleFlag: (id: string) => void;
  readonly onSetUnread: (id: string, unread: boolean) => Promise<boolean>;
  readonly onMoveToFolder: (id: string, folder: ChosenFolder) => void;
  readonly onChangeRsvp: (inviteId: string, status: RsvpStatus) => void;
  readonly contacts: ReadonlyArray<ContactSuggestionView>;
  readonly askActions: AskActions;
  readonly onSendMailReply: (input: StageMailReplyInput) => Promise<boolean>;
  readonly onOpenSearch: () => void;
  readonly onOpenCompose: () => void;
  /** The page of a new message, which stands in the place of the open item while it is written. */
  readonly newMessage?: ReactNode;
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
  readonly onNavigateCitation: JumpTo;
  readonly onMailNote: NoteSharing["onSendAsMail"];
  readonly noteReminders: NoteSharing["reminders"];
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
    readonly isCovered: boolean;
    readonly chatFocus: ReturnType<typeof useInboxChatFocus>;
    readonly onOpenNote: (noteId: string) => void;
  },
) {
  const { selectedItem, selectedKnowledgeItem = null, isCovered } = props;
  if (selectedKnowledgeItem !== null) {
    if (selectedKnowledgeItem.kind === "reminder") {
      return props.renderReminder({ reminder: selectedKnowledgeItem.reminder, isCovered });
    }
    return (
      <KnowledgeDetailPane
        item={selectedKnowledgeItem}
        revision={props.revision}
        onOpenNote={props.onOpenNote}
        onJumpTo={props.onNavigateCitation}
        sharing={{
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
  if (selectedItem.kind === "channel") {
    return (
      <InboxChatPane
        item={selectedItem}
        channels={props.channels}
        directMessages={props.directMessages}
        conversation={props.conversation}
        conversationActions={props.conversationActions}
        openedMention={props.openedMention}
        triage={props}
        messageBoxRef={props.chatFocus.chatBoxRef}
        clickCount={props.chatFocus.clickCount}
        onShowNewerMention={() => props.onSelectItem(selectedItem.id, { markRead: true })}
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
        onEnableSend={props.onEnableSend}
        onUpdateDraft={props.onUpdateDraft}
        onDiscard={props.onDiscardDraft}
        onApproveDraft={props.onApproveDraft}
        onNavigateCitation={props.onNavigateCitation}
      />
    );
  }
  return props.renderReminder({ inboxItem: selectedItem, isCovered });
}

/** Unified Inbox two-pane view wiring live mail, chat, calendar RSVP, and agent drafts. */
export function InboxWorkspaceView(props: InboxWorkspaceViewProps) {
  const { selectedItem, selectedKnowledgeItem = null, openedMention } = props;
  const { onNavigateCitation } = props;
  const isCovered = props.newMessage !== undefined;
  const currentNoteId =
    selectedKnowledgeItem?.kind === "note" ? selectedKnowledgeItem.note.id : null;
  const handleOpenNote = useInboxCover({
    isCovered,
    currentNoteId,
    pickCount: props.pickCount,
    onNavigateNote: (noteId) => onNavigateCitation("inbox", noteId),
  });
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
        title={props.folderLabel ?? "Inbox"}
        lines={props.lines}
        items={props.items}
        folder={props.mailFolder}
        readingFirstTime={props.zeroFacts.readingFirstTime}
        selectedId={isCovered ? null : (selectedItem?.id ?? null)}
        previewDisabled={isCovered}
        rsvpById={props.rsvpById}
        accountFilterLabel={props.accountFilter}
        onClearFilter={props.onClearFilter}
        onSelectItem={pickItem}
        onClickSelected={chatFocus.writeInChat}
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
      {props.newMessage}
      <div className={isCovered ? "hidden" : "contents"} aria-hidden={isCovered || undefined}>
        <ActiveInboxDetailPane
          {...openItemProps}
          isCovered={isCovered}
          chatFocus={chatFocus}
          onOpenNote={handleOpenNote}
        />
      </div>
    </>
  );
}
