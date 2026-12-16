import type { InboxItem, RsvpStatus } from "../lib/workspaceTypes.ts";
import { AgentDraftPane } from "./AgentDraftPane.tsx";
import { InboxChatPane } from "./InboxChatPane.tsx";
import { InboxFeedPane } from "./InboxFeedPane.tsx";
import { InboxZeroPane } from "./InboxZeroPane.tsx";
import { InviteRsvpPane } from "./InviteRsvpPane.tsx";
import { MailDetailPane } from "./MailDetailPane.tsx";

interface InboxWorkspaceViewProps {
  readonly items: ReadonlyArray<InboxItem>;
  readonly selectedItem: InboxItem | null;
  readonly rsvpById: Readonly<Record<string, RsvpStatus>>;
  readonly onSelectItem: (id: string) => void;
  readonly onSettle: (id: string) => void;
  readonly onToggleFlag: (id: string) => void;
  readonly onChangeRsvp: (inviteId: string, status: RsvpStatus) => void;
  readonly onOpenSearch: () => void;
  readonly onOpenCompose: () => void;
  readonly onOpenSnooze: () => void;
  readonly onOpenChannel: (channelId: string) => void;
  readonly onOpenCalendar: () => void;
}

export function InboxWorkspaceView({
  items,
  selectedItem,
  rsvpById,
  onSelectItem,
  onSettle,
  onToggleFlag,
  onChangeRsvp,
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
        onSelectItem={onSelectItem}
        onOpenSearch={onOpenSearch}
        onOpenCompose={onOpenCompose}
      />

      {selectedItem === null && <InboxZeroPane onOpenSearch={onOpenSearch} />}
      {selectedItem?.kind === "mail" && (
        <MailDetailPane
          item={selectedItem}
          onSettle={onSettle}
          onToggleFlag={onToggleFlag}
          onOpenSnooze={onOpenSnooze}
        />
      )}
      {selectedItem?.kind === "channel" && (
        <InboxChatPane
          item={selectedItem}
          onSettle={onSettle}
          onOpenSnooze={onOpenSnooze}
          onOpenChannelStream={onOpenChannel}
        />
      )}
      {selectedItem?.kind === "calendar" && (
        <InviteRsvpPane
          item={selectedItem}
          rsvpStatus={rsvpById[selectedItem.id] ?? "pending"}
          onChangeRsvp={(status) => onChangeRsvp(selectedItem.id, status)}
          onSettle={onSettle}
          onOpenSnooze={onOpenSnooze}
          onOpenCalendar={onOpenCalendar}
        />
      )}
      {selectedItem?.kind === "agent" && (
        <AgentDraftPane item={selectedItem} onDiscard={onSettle} onApproveAndSend={onSettle} />
      )}
    </>
  );
}
