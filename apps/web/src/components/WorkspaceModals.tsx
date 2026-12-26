import type { SafetySwitches } from "@airdust/contracts";

import type { useCalendarVisibility } from "../lib/calendarVisibility.ts";
import { useCallLobby } from "../lib/callLobby.ts";
import { writeToGuests } from "../lib/event/writeToGuests.ts";
import type { SavedEmail } from "../lib/savedDrafts.ts";
import type {
  AccountSummary,
  ActiveModal,
  AttachedFileItem,
  CalendarEventItem,
  CalendarEventMutationInput,
  ContactSuggestionView,
  NavSection,
  SourceStatusSummary,
} from "../lib/workspaceTypes.ts";
import { CalendarEventModal } from "./CalendarEventModal.tsx";
import { ComposeModal } from "./ComposeModal.tsx";
import { SnoozeModal } from "./SnoozeModal.tsx";

interface WorkspaceModalsProps {
  readonly activeModal: ActiveModal;
  readonly composedEmail?: SavedEmail | undefined;
  readonly daemonMode: "live" | "local-fixtures";
  readonly safety: SafetySwitches | null;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly accountId: string | null;
  readonly contacts: ReadonlyArray<ContactSuggestionView>;
  readonly sources: ReadonlyArray<SourceStatusSummary>;
  readonly calendarEventId: string;
  readonly calendarVisibility: ReturnType<typeof useCalendarVisibility>;
  readonly calendarEvent: CalendarEventItem | null | undefined;
  readonly nowMs: number;
  readonly revision: number;
  readonly hiddenAccountIds: ReadonlySet<string>;
  readonly onClose: () => void;
  readonly onChangeSafetyMode: (patch: Partial<SafetySwitches>) => Promise<boolean>;
  readonly onSaveCalendarEvent: (input: CalendarEventMutationInput) => Promise<boolean>;
  readonly onSelectCalendarEvent?: ((eventId: string) => void) | undefined;
  readonly onDeleteCalendarEvent: (eventId: string) => Promise<boolean>;
  readonly onDiscardKeptEdit: (eventId: string) => Promise<boolean>;
  readonly onAnswerInCalendar: (eventId: string) => Promise<void>;
  readonly onJumpTo: (
    targetSection: NavSection,
    targetId?: string,
    channelId?: string,
    threadParentId?: string,
  ) => void;
  readonly onWriteEmail: (email: SavedEmail) => void;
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
    case "calendar-event":
    case "command-palette":
    case "new-chat":
    case "settings":
      return null;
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
          formContext={{
            accounts: props.accounts,
            contacts: props.contacts,
            visibility: props.calendarVisibility,
            allowSend: props.safety?.allowSend === true,
            nowMs: props.nowMs,
            useUtc: props.daemonMode === "local-fixtures",
            revision: props.revision,
          }}
          canWrite={
            props.safety?.allowCalendarChanges === true || props.daemonMode === "local-fixtures"
          }
          onAllowWriteback={() => props.onChangeSafetyMode({ allowCalendarChanges: true })}
          onShowCalendar={(accountId) => {
            props.calendarVisibility.setAccountsVisible([accountId], true);
          }}
          onSaveEvent={props.onSaveCalendarEvent}
          onSelectEvent={props.onSelectCalendarEvent}
          onDeleteEvent={props.onDeleteCalendarEvent}
          onDiscardKeptEdit={props.onDiscardKeptEdit}
          onOpenInCalendar={props.onAnswerInCalendar}
          onMessage={(event) => props.onWriteEmail(writeToGuests(event, props.accounts))}
          onOpenAttached={(item) => {
            props.onClose();
            props.onJumpTo(item.targetSection, item.targetId, item.channelId, item.threadParentId);
          }}
          onClose={props.onClose}
        />
      </div>
      <OpenModal {...props} />
    </>
  );
}
