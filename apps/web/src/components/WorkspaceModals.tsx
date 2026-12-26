import type { SafetySwitches } from "@airdust/contracts";

import { useCallLobby } from "../lib/callLobby.ts";
import type { JumpTo } from "../lib/paletteActions.ts";
import type { SavedEmail } from "../lib/savedDrafts.ts";
import type {
  AccountSummary,
  ActiveModal,
  AttachedFileItem,
  CalendarEventItem,
  CalendarEventMutationInput,
  ChatChannel,
  ContactSuggestionView,
  GlobalSearchResponse,
  InboxItem,
  RsvpStatus,
  SourceStatusSummary,
} from "../lib/workspaceTypes.ts";
import { CalendarEventModal } from "./CalendarEventModal.tsx";
import { CommandPaletteModal } from "./CommandPaletteModal.tsx";
import { ComposeModal } from "./ComposeModal.tsx";
import { SnoozeModal } from "./SnoozeModal.tsx";

interface WorkspaceModalsProps {
  readonly activeModal: ActiveModal;
  readonly composedEmail?: SavedEmail | undefined;
  readonly daemonMode: "live" | "local-fixtures";
  readonly safety: SafetySwitches | null;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly accountId: string | null;
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly revision: number;
  readonly contacts: ReadonlyArray<ContactSuggestionView>;
  readonly sources: ReadonlyArray<SourceStatusSummary>;
  readonly recentItems: ReadonlyArray<InboxItem>;
  readonly calendarEventId: string;
  readonly calendarEvent: CalendarEventItem | null | undefined;
  readonly nowMs: number;
  readonly hiddenAccountIds: ReadonlySet<string>;
  readonly onSearch: (query: string) => Promise<GlobalSearchResponse>;
  readonly onClose: () => void;
  readonly onChangeSafetyMode: (patch: Partial<SafetySwitches>) => Promise<boolean>;
  readonly onChangeRsvp: (inviteId: string, status: RsvpStatus) => void;
  readonly onSaveCalendarEvent: (input: CalendarEventMutationInput) => Promise<boolean>;
  readonly onDeleteCalendarEvent: (eventId: string) => Promise<boolean>;
  readonly onDiscardKeptEdit: (eventId: string) => Promise<boolean>;
  readonly onAnswerInCalendar: (eventId: string) => Promise<void>;
  readonly onJumpTo: JumpTo;
  readonly onOpenChannel: (channelId: string) => void;
  readonly onOpenCompose: () => void;
  readonly onStageEmail: (input: {
    readonly sendId: string;
    readonly accountId: string;
    readonly target: string;
    readonly cc: string;
    readonly bcc: string;
    readonly subject: string;
    readonly body: string;
    readonly attachments: ReadonlyArray<AttachedFileItem>;
  }) => Promise<boolean>;
  readonly onSnoozeCurrent: (label: string, wakeAt: number) => void;
}

function OpenModal(props: WorkspaceModalsProps) {
  switch (props.activeModal) {
    case null:
    case "unsent":
    case "calendar-event":
    case "settings":
      return null;
    case "command-palette":
      return (
        <CommandPaletteModal
          recentItems={props.recentItems}
          channels={props.channels.filter((channel) => !channel.isRepeated)}
          revision={props.revision}
          onSearch={props.onSearch}
          onClose={props.onClose}
          onJumpTo={props.onJumpTo}
          onOpenChannel={props.onOpenChannel}
          onOpenCompose={props.onOpenCompose}
        />
      );
    case "compose":
      return (
        <ComposeModal
          key={props.composedEmail?.id}
          openedEmail={props.composedEmail}
          daemonMode={props.daemonMode}
          accounts={props.accounts}
          accountId={props.accountId}
          allowSend={props.safety?.allowSend === true}
          contacts={props.contacts}
          onStageEmail={props.onStageEmail}
          onClose={props.onClose}
        />
      );
    case "snooze":
      return (
        <SnoozeModal
          fixedNowMs={props.daemonMode === "local-fixtures" ? props.nowMs : undefined}
          revision={props.revision}
          calendars={{ accounts: props.accounts, hiddenAccountIds: props.hiddenAccountIds }}
          isCalendarRead={props.sources.some(
            ({ id, configured }) => id === "calendar" && configured,
          )}
          onClose={props.onClose}
          onPick={(label, wakeAt) => {
            props.onSnoozeCurrent(label, wakeAt);
            props.onClose();
          }}
        />
      );
  }
}

/** Modal host connecting all overlays to live `airdustd` RPC queries and mutations. */
export function WorkspaceModals(props: WorkspaceModalsProps) {
  const isJoining = useCallLobby() !== null;
  return (
    <>
      <div className="contents" inert={isJoining}>
        <CalendarEventModal
          isOpen={props.activeModal === "calendar-event"}
          eventId={props.calendarEventId}
          event={props.calendarEvent}
          accounts={props.accounts}
          useUtc={props.daemonMode === "local-fixtures"}
          canWrite={
            props.safety?.allowCalendarChanges === true || props.daemonMode === "local-fixtures"
          }
          onAllowWriteback={() => props.onChangeSafetyMode({ allowCalendarChanges: true })}
          onChangeRsvp={props.onChangeRsvp}
          onSaveEvent={props.onSaveCalendarEvent}
          onDeleteEvent={props.onDeleteCalendarEvent}
          onDiscardKeptEdit={props.onDiscardKeptEdit}
          onAnswerInCalendar={props.onAnswerInCalendar}
          onClose={props.onClose}
        />
      </div>
      <OpenModal {...props} />
    </>
  );
}
