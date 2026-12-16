import { MOCK_TODAY_DAY } from "../lib/mockCalendarData.ts";
import type { DraftEditState } from "../lib/useInboxState.ts";
import type { ChatEntry, InboxItem, RsvpStatus, SentReply } from "../lib/workspaceTypes.ts";
import { AgentDraftPane } from "./AgentDraftPane.tsx";
import { InboxChatPane } from "./InboxChatPane.tsx";
import { InboxFeedPane } from "./InboxFeedPane.tsx";
import { InboxZeroPane } from "./InboxZeroPane.tsx";
import { InviteRsvpPane } from "./InviteRsvpPane.tsx";
import { MailDetailPane } from "./MailDetailPane.tsx";

interface InboxWorkspaceViewProps {
  readonly items: ReadonlyArray<InboxItem>;
  readonly selectedItem: InboxItem | null;
  readonly accountFilter?: string | null | undefined;
  readonly rsvpById: Readonly<Record<string, RsvpStatus>>;
  readonly mailReplies: Readonly<Record<string, ReadonlyArray<SentReply>>>;
  readonly draftEdits: Readonly<Record<string, DraftEditState>>;
  readonly chatMessagesByKey: Readonly<Record<string, ReadonlyArray<ChatEntry>>>;
  readonly threadReplyCount: number;
  readonly onClearFilter?: (() => void) | undefined;
  readonly onSelectItem: (id: string) => void;
  readonly onSettle: (id: string) => void;
  readonly onArchive: (id: string) => void;
  readonly onDelete: (id: string) => void;
  readonly onApproveDraft: (id: string) => void;
  readonly onUpdateDraftEdit: (itemId: string, patch: Partial<DraftEditState>) => void;
  readonly onToggleFlag: (id: string) => void;
  readonly onChangeRsvp: (inviteId: string, status: RsvpStatus) => void;
  readonly onSendMailReply: (
    itemId: string,
    body: string,
    account: string,
    recipients?: string,
  ) => void;
  readonly onSendChatMessage: (channelKey: string, body: string) => void;
  readonly onOpenSearch: () => void;
  readonly onOpenCompose: () => void;
  readonly onOpenSnooze: () => void;
  readonly onOpenChannel: (channelId: string) => void;
  readonly onOpenCalendar: (day?: number) => void;
}

export function InboxWorkspaceView({
  items,
  selectedItem,
  accountFilter = null,
  rsvpById,
  mailReplies,
  draftEdits,
  chatMessagesByKey,
  threadReplyCount,
  onClearFilter,
  onSelectItem,
  onSettle,
  onArchive,
  onDelete,
  onApproveDraft,
  onUpdateDraftEdit,
  onToggleFlag,
  onChangeRsvp,
  onSendMailReply,
  onSendChatMessage,
  onOpenSearch,
  onOpenCompose,
  onOpenSnooze,
  onOpenChannel,
  onOpenCalendar,
}: InboxWorkspaceViewProps) {
  return (
    <>
      <InboxFeedPane
        items={items}
        selectedId={selectedItem?.id ?? null}
        rsvpById={rsvpById}
        accountFilter={accountFilter}
        onClearFilter={onClearFilter}
        onSelectItem={onSelectItem}
        onOpenSearch={onOpenSearch}
        onOpenCompose={onOpenCompose}
      />

      {selectedItem === null && (
        <InboxZeroPane
          accountFilter={accountFilter}
          onClearFilter={onClearFilter}
          onOpenSearch={onOpenSearch}
        />
      )}
      {selectedItem?.kind === "mail" && (
        <MailDetailPane
          item={selectedItem}
          replies={mailReplies[selectedItem.id] ?? []}
          onSettle={onSettle}
          onArchive={onArchive}
          onDelete={onDelete}
          onToggleFlag={onToggleFlag}
          onOpenSnooze={onOpenSnooze}
          onSendReply={(body, recipients) =>
            onSendMailReply(selectedItem.id, body, selectedItem.account, recipients)
          }
        />
      )}
      {selectedItem?.kind === "channel" && (
        <InboxChatPane
          item={selectedItem}
          messages={chatMessagesByKey[selectedItem.sender] ?? []}
          threadReplyCount={threadReplyCount}
          onSettle={onSettle}
          onOpenSnooze={onOpenSnooze}
          onOpenChannelStream={onOpenChannel}
          onSendMessage={(body) => onSendChatMessage(selectedItem.sender, body)}
        />
      )}
      {selectedItem?.kind === "calendar" && (
        <InviteRsvpPane
          item={selectedItem}
          rsvpStatus={rsvpById[selectedItem.id] ?? "pending"}
          onChangeRsvp={(status) => onChangeRsvp(selectedItem.id, status)}
          onSettle={onSettle}
          onOpenSnooze={onOpenSnooze}
          onOpenCalendar={() =>
            onOpenCalendar(selectedItem.id === "invite-board" ? 16 : MOCK_TODAY_DAY)
          }
        />
      )}
      {selectedItem?.kind === "agent" && (
        <AgentDraftPane
          item={selectedItem}
          draftEdit={draftEdits[selectedItem.id]}
          onUpdateDraftEdit={(patch) => onUpdateDraftEdit(selectedItem.id, patch)}
          onDiscard={onDelete}
          onApproveAndSend={onApproveDraft}
          onJumpToSource={onSelectItem}
        />
      )}
    </>
  );
}
