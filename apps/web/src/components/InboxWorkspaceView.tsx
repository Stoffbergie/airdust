import type { StageMailReplyInput } from "../lib/workspaceActions.ts";
import type { SelectedKnowledgeItem } from "../lib/workspaceSlices.ts";
import type {
  AgentDraftDetailView,
  ChatEntry,
  HoverPeekView,
  InboxItem,
  MailThreadDetail,
  NavSection,
  RsvpHorizonView,
  RsvpStatus,
} from "../lib/workspaceTypes.ts";
import { AgentDraftPane } from "./AgentDraftPane.tsx";
import { InboxChatPane } from "./InboxChatPane.tsx";
import { InboxFeedPane } from "./InboxFeedPane.tsx";
import { InboxZeroPane } from "./InboxZeroPane.tsx";
import { InviteRsvpPane } from "./InviteRsvpPane.tsx";
import { MailDetailPane } from "./MailDetailPane.tsx";
import { useFullNoteBody } from "./NotesLibraryView.tsx";
import { ActionButton } from "./ui/action-button.tsx";

interface InboxWorkspaceViewProps {
  readonly feedTitle?: string | undefined;
  readonly isSettledOrSnoozed?: boolean | undefined;
  readonly items: ReadonlyArray<InboxItem>;
  readonly selectedItem: InboxItem | null;
  readonly selectedKnowledgeItem?: SelectedKnowledgeItem | undefined;
  readonly mailDetail: MailThreadDetail | null;
  readonly openedMessageId: string | null;
  readonly rsvpHorizon: RsvpHorizonView | null;
  readonly drafts: ReadonlyArray<AgentDraftDetailView>;
  readonly chatMessages: ReadonlyArray<ChatEntry>;
  readonly peekCache: Readonly<Record<string, HoverPeekView>>;
  readonly totalIndexedItems: number;
  readonly hasAccounts?: boolean | undefined;
  readonly readingFirstTime: boolean;
  readonly nextUpcomingEvent?: { readonly title: string; readonly timeLabel: string } | undefined;
  readonly allowSend: boolean;
  readonly shortcutsDisabled?: boolean | undefined;
  readonly accountFilter?: string | null | undefined;
  readonly rsvpById: Readonly<Record<string, RsvpStatus>>;
  readonly onClearFilter?: (() => void) | undefined;
  readonly onSelectItem: (id: string) => void;
  readonly onRequestPeek: (id: string, rev: number) => void;
  readonly onSettle: (id: string) => void;
  readonly onRestoreToInbox?: ((id: string) => void) | undefined;
  readonly onArchive: (id: string) => void;
  readonly onDelete: (id: string) => void;
  readonly onApproveDraft: (id: string) => void;
  readonly onUpdateDraft: (patch: {
    readonly inboxId: string;
    readonly closingText?: string | undefined;
    readonly toggleClaimId?: string | undefined;
    readonly removeToEmail?: string | undefined;
    readonly addToRecipient?: { readonly name: string; readonly email: string } | undefined;
  }) => void;
  readonly onToggleFlag: (id: string) => void;
  readonly onChangeRsvp: (inviteId: string, status: RsvpStatus, proposedSlotLabel?: string) => void;
  readonly onSendMailReply: (input: StageMailReplyInput) => Promise<boolean>;
  readonly onSendChatMessage: (channelKey: string, body: string) => Promise<boolean>;
  readonly onOpenSearch: () => void;
  readonly onOpenCompose: () => void;
  readonly onOpenSnooze: () => void;
  readonly onOpenSnoozeFor: (id: string) => void;
  readonly onCancelOutbox: (outboxId: string, inboxId: string) => void;
  readonly onEnableSend: () => void;
  readonly onOpenSources?: (() => void) | undefined;
  readonly onOpenChannel: (channelId: string) => void;
  readonly onOpenCalendar: (eventId?: string) => void;
  readonly onAnswerInCalendar: (eventId: string) => Promise<void>;
  readonly onNavigateCitation: (section: NavSection, inboxId?: string, channelId?: string) => void;
}

function KnowledgeDetailPane({ item }: { readonly item: NonNullable<SelectedKnowledgeItem> }) {
  const fullBody = useFullNoteBody(item.kind === "note" ? item.note : undefined);

  if (item.kind === "loading") return <main className="airdust-sheet-canvas" />;
  if (item.kind === "missing") {
    return (
      <main className="airdust-sheet-canvas flex min-w-0 items-center justify-center text-[13px] text-ink-muted">
        This item is no longer available.
      </main>
    );
  }
  if (item.kind === "note") {
    const body =
      fullBody !== null && fullBody.length > 0 ? fullBody : item.note.bodyText || item.note.snippet;
    return (
      <main className="airdust-sheet-canvas flex min-w-0 flex-col overflow-y-auto px-8 py-7">
        <div className="text-[12px] font-medium text-ink-muted">
          Apple Notes · {item.note.folderName} · {item.note.updatedTime}
        </div>
        <h1 className="mt-1.5 text-[20px] font-[650] tracking-[-0.02em] text-ink">
          {item.note.title}
        </h1>
        <p className="mt-4 max-w-[68ch] text-[14px] leading-6 whitespace-pre-wrap text-ink-secondary">
          {item.note.locked ? "Locked note (contents stay private in Apple Notes)." : body}
        </p>
      </main>
    );
  }
  return (
    <main className="airdust-sheet-canvas flex min-w-0 flex-col overflow-y-auto px-8 py-7">
      <div className="text-[12px] font-medium text-ink-muted">
        Apple Reminders · {item.reminder.listName}
        {item.reminder.dueLabel !== undefined ? ` · ${item.reminder.dueLabel}` : ""}
      </div>
      <h1 className="mt-1.5 text-[20px] font-[650] tracking-[-0.02em] text-ink">
        {item.reminder.title}
      </h1>
      <div className="mt-3 text-[13px] text-ink-secondary">
        {item.reminder.completed ? "Completed" : "Open"}
        {item.reminder.sectionName !== undefined ? ` · ${item.reminder.sectionName}` : ""}
      </div>
    </main>
  );
}

function ReminderInboxDetailPane(props: {
  readonly item: InboxItem;
  readonly isOutOfInbox: boolean;
  readonly onSettle: (id: string) => void;
  readonly onRestoreToInbox?: ((id: string) => void) | undefined;
  readonly onOpenSnooze: () => void;
  readonly onOpenReminders: () => void;
}) {
  return (
    <main className="airdust-sheet-canvas flex min-w-0 flex-col overflow-y-auto px-10 py-8">
      <div className="text-[12px] font-medium text-ink-muted">
        Apple Reminders · {props.item.sender} · {props.item.time}
      </div>
      <h2 className="mt-2 text-[24px] leading-8 font-[650] tracking-[-0.025em] text-ink">
        {props.item.title}
      </h2>
      {props.item.snippet.length > 0 && (
        <div className="mt-3 text-[13.5px] text-ink-secondary">{props.item.snippet}</div>
      )}
      <div className="mt-6 flex flex-wrap items-center gap-2">
        {props.isOutOfInbox ? (
          <ActionButton
            tone="primary"
            size="md"
            onClick={() => props.onRestoreToInbox?.(props.item.id)}
          >
            Move to Inbox
          </ActionButton>
        ) : (
          <ActionButton tone="primary" size="md" onClick={() => props.onSettle(props.item.id)}>
            Settle
          </ActionButton>
        )}
        <ActionButton tone="secondary" size="md" onClick={props.onOpenSnooze}>
          Snooze
        </ActionButton>
        <ActionButton tone="ghost" size="md" onClick={props.onOpenReminders}>
          Open Reminders
        </ActionButton>
      </div>
    </main>
  );
}

function hasLeftInbox(item: InboxItem): boolean {
  return item.triageState !== undefined && item.triageState !== "open";
}

function ActiveInboxDetailPane(props: InboxWorkspaceViewProps) {
  const { selectedItem, selectedKnowledgeItem = null } = props;
  if (selectedKnowledgeItem !== null) {
    return <KnowledgeDetailPane item={selectedKnowledgeItem} />;
  }
  if (selectedItem === null) {
    return (
      <InboxZeroPane
        accountFilter={props.accountFilter}
        totalIndexedItems={props.totalIndexedItems}
        hasAccounts={props.hasAccounts}
        readingFirstTime={props.readingFirstTime}
        nextUpcomingEvent={props.nextUpcomingEvent}
        onClearFilter={props.onClearFilter}
        onOpenSources={props.onOpenSources}
      />
    );
  }
  const isOutOfInbox = props.isSettledOrSnoozed || hasLeftInbox(selectedItem);
  if (selectedItem.kind === "mail") {
    return (
      <MailDetailPane
        item={selectedItem}
        detail={props.mailDetail}
        openedMessageId={props.openedMessageId}
        allowSend={props.allowSend}
        shortcutsDisabled={props.shortcutsDisabled}
        isSettledOrSnoozed={isOutOfInbox}
        onSettle={props.onSettle}
        onRestoreToInbox={props.onRestoreToInbox}
        onArchive={props.onArchive}
        onDelete={props.onDelete}
        onToggleFlag={props.onToggleFlag}
        onOpenSnooze={props.onOpenSnooze}
        onCancelOutbox={props.onCancelOutbox}
        onEnableSend={props.onEnableSend}
        onSendReply={(body, recipients) =>
          props.onSendMailReply({
            inboxId: selectedItem.id,
            accountId: selectedItem.accountId,
            accountAddress: props.mailDetail?.accountAddress ?? selectedItem.account,
            body,
            recipients,
          })
        }
      />
    );
  }
  if (selectedItem.kind === "channel") {
    return (
      <InboxChatPane
        item={selectedItem}
        messages={props.chatMessages}
        allowSend={props.allowSend}
        onSettle={props.onSettle}
        onOpenSnooze={props.onOpenSnooze}
        onOpenChannelStream={props.onOpenChannel}
        onSendMessage={(body) =>
          props.onSendChatMessage(selectedItem.channelId ?? selectedItem.sender, body)
        }
      />
    );
  }
  if (selectedItem.kind === "calendar") {
    return (
      <InviteRsvpPane
        item={selectedItem}
        horizon={props.rsvpHorizon}
        rsvpStatus={props.rsvpById[selectedItem.id] ?? "pending"}
        onChangeRsvp={(status, proposedSlotLabel) =>
          props.onChangeRsvp(selectedItem.id, status, proposedSlotLabel)
        }
        onSettle={props.onSettle}
        onOpenSnooze={props.onOpenSnooze}
        onOpenCalendar={() => props.onOpenCalendar(props.rsvpHorizon?.eventId)}
        onAnswerInCalendar={props.onAnswerInCalendar}
      />
    );
  }
  if (selectedItem.kind === "agent") {
    return (
      <AgentDraftPane
        item={selectedItem}
        draft={props.drafts.find((draft) => draft.inboxId === selectedItem.id)}
        onUpdateDraft={props.onUpdateDraft}
        onDiscard={props.onDelete}
        onApproveDraft={props.onApproveDraft}
        onNavigateCitation={props.onNavigateCitation}
      />
    );
  }
  return (
    <ReminderInboxDetailPane
      {...props}
      item={selectedItem}
      isOutOfInbox={isOutOfInbox}
      onOpenReminders={() => props.onNavigateCitation("reminders")}
    />
  );
}

/** Unified Inbox two-pane view wiring live mail, chat, calendar RSVP, and agent drafts. */
export function InboxWorkspaceView(props: InboxWorkspaceViewProps) {
  return (
    <>
      <InboxFeedPane
        title={props.feedTitle}
        isSettledOrSnoozed={props.isSettledOrSnoozed}
        items={props.items}
        selectedId={props.selectedItem?.id ?? null}
        rsvpById={props.rsvpById}
        peekCache={props.peekCache}
        accountFilterLabel={props.accountFilter}
        onClearFilter={props.onClearFilter}
        onSelectItem={props.onSelectItem}
        onRequestPeek={props.onRequestPeek}
        onSettle={props.onSettle}
        onRestoreToInbox={props.onRestoreToInbox}
        onArchive={props.onArchive}
        onDelete={props.onDelete}
        onToggleFlag={props.onToggleFlag}
        onOpenSnoozeFor={props.onOpenSnoozeFor}
        onOpenSearch={props.onOpenSearch}
        onOpenCompose={props.onOpenCompose}
      />
      <ActiveInboxDetailPane {...props} />
    </>
  );
}
