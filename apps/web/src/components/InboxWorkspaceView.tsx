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

interface InboxWorkspaceViewProps {
  readonly feedTitle?: string | undefined;
  readonly isSettledOrSnoozed?: boolean | undefined;
  readonly items: ReadonlyArray<InboxItem>;
  readonly selectedItem: InboxItem | null;
  readonly selectedKnowledgeItem?: SelectedKnowledgeItem | undefined;
  readonly mailDetail: MailThreadDetail | null;
  readonly rsvpHorizon: RsvpHorizonView | null;
  readonly drafts: ReadonlyArray<AgentDraftDetailView>;
  readonly chatMessages: ReadonlyArray<ChatEntry>;
  readonly peekCache: Readonly<Record<string, HoverPeekView>>;
  readonly totalIndexedItems: number;
  readonly hasAccounts?: boolean | undefined;
  readonly nextUpcomingEvent?: { readonly title: string; readonly timeLabel: string } | undefined;
  readonly allowSend: boolean;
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
  readonly onOpenSources?: (() => void) | undefined;
  readonly onOpenChannel: (channelId: string) => void;
  readonly onOpenCalendar: (day?: number) => void;
  readonly onNavigateCitation: (section: NavSection, inboxId?: string, channelId?: string) => void;
}

function KnowledgeDetailPane({ item }: { readonly item: NonNullable<SelectedKnowledgeItem> }) {
  if (item.kind === "note") {
    return (
      <main className="airdust-sheet-canvas flex min-w-0 flex-col overflow-y-auto px-8 py-7">
        <div className="text-[12px] font-medium text-ink-muted">
          Apple Notes · {item.note.folderName} · {item.note.updatedTime}
        </div>
        <h1 className="mt-1.5 text-[20px] font-[650] tracking-[-0.02em] text-ink">
          {item.note.title}
        </h1>
        <p className="mt-4 max-w-[68ch] text-[14px] leading-6 whitespace-pre-wrap text-ink-secondary">
          {item.note.locked
            ? "Locked note (contents stay private in Apple Notes)."
            : item.note.snippet}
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

/** Unified Inbox two-pane view wiring live mail, chat, calendar RSVP, and agent drafts. */
export function InboxWorkspaceView(props: InboxWorkspaceViewProps) {
  const { selectedItem, selectedKnowledgeItem = null } = props;
  const activeDraft =
    selectedItem?.kind === "agent"
      ? props.drafts.find((d) => d.inboxId === selectedItem.id)
      : undefined;

  return (
    <>
      <InboxFeedPane
        title={props.feedTitle}
        items={props.items}
        selectedId={selectedItem?.id ?? null}
        rsvpById={props.rsvpById}
        peekCache={props.peekCache}
        accountFilterLabel={props.accountFilter}
        onClearFilter={props.onClearFilter}
        onSelectItem={props.onSelectItem}
        onRequestPeek={props.onRequestPeek}
        onOpenSearch={props.onOpenSearch}
        onOpenCompose={props.onOpenCompose}
      />

      {selectedKnowledgeItem !== null && <KnowledgeDetailPane item={selectedKnowledgeItem} />}
      {selectedKnowledgeItem === null && selectedItem === null && (
        <InboxZeroPane
          accountFilter={props.accountFilter}
          totalIndexedItems={props.totalIndexedItems}
          hasAccounts={props.hasAccounts}
          nextUpcomingEvent={props.nextUpcomingEvent}
          onClearFilter={props.onClearFilter}
          onOpenSources={props.onOpenSources}
        />
      )}
      {selectedItem?.kind === "mail" && (
        <MailDetailPane
          item={selectedItem}
          detail={props.mailDetail}
          allowSend={props.allowSend}
          isSettledOrSnoozed={props.isSettledOrSnoozed}
          onSettle={props.onSettle}
          onRestoreToInbox={props.onRestoreToInbox}
          onArchive={props.onArchive}
          onDelete={props.onDelete}
          onToggleFlag={props.onToggleFlag}
          onOpenSnooze={props.onOpenSnooze}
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
      )}
      {selectedItem?.kind === "channel" && (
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
      )}
      {selectedItem?.kind === "calendar" && (
        <InviteRsvpPane
          item={selectedItem}
          horizon={props.rsvpHorizon}
          rsvpStatus={props.rsvpById[selectedItem.id] ?? "pending"}
          onChangeRsvp={(status, proposedSlotLabel) =>
            props.onChangeRsvp(selectedItem.id, status, proposedSlotLabel)
          }
          onSettle={props.onSettle}
          onOpenSnooze={props.onOpenSnooze}
          onOpenCalendar={() => props.onOpenCalendar(selectedItem.calendarDayNum)}
        />
      )}
      {selectedItem?.kind === "agent" && (
        <AgentDraftPane
          item={selectedItem}
          draft={activeDraft}
          onUpdateDraft={props.onUpdateDraft}
          onDiscard={props.onDelete}
          onApproveDraft={props.onApproveDraft}
          onNavigateCitation={props.onNavigateCitation}
        />
      )}
    </>
  );
}
