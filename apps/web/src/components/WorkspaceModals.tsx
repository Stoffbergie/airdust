import type { SafetySwitches } from "@airdust/contracts";

import type { useCalendarVisibility } from "../lib/calendarVisibility.ts";
import { useCallLobby } from "../lib/callLobby.ts";
import type { Look } from "../lib/look.ts";
import type { JumpTo } from "../lib/paletteActions.ts";
import type { SavedEmail } from "../lib/savedDrafts.ts";
import type {
  AccountSummary,
  ActiveModal,
  AppIconTheme,
  AttachedFileItem,
  CalendarEventItem,
  CalendarEventMutationInput,
  ChatChannel,
  ContactSuggestionView,
  GlobalSearchResponse,
  InboxItem,
  NoteSummaryView,
  OutboxEntryView,
  ReminderSummaryView,
  RsvpStatus,
  SourceSetupId,
  SourceStatusSummary,
} from "../lib/workspaceTypes.ts";
import { CalendarEventModal } from "./CalendarEventModal.tsx";
import { CommandPaletteModal } from "./CommandPaletteModal.tsx";
import { ComposeModal } from "./ComposeModal.tsx";
import { SettingsModal } from "./SettingsModal.tsx";
import { SnoozeModal } from "./SnoozeModal.tsx";

interface WorkspaceModalsProps {
  readonly activeModal: ActiveModal;
  readonly composedEmail?: SavedEmail | undefined;
  readonly workspaceLoaded: boolean;
  readonly look: Look;
  readonly appIcon: AppIconTheme;
  readonly unloadOnClose: boolean;
  readonly launchAtLogin: boolean;
  readonly isStayingOffline: boolean;
  readonly daemonVersion: string;
  readonly daemonMode: "live" | "local-fixtures";
  readonly safety: SafetySwitches | null;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly accountId: string | null;
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly revision: number;
  readonly contacts: ReadonlyArray<ContactSuggestionView>;
  readonly sources: ReadonlyArray<SourceStatusSummary>;
  readonly notes: ReadonlyArray<NoteSummaryView>;
  readonly reminders: ReadonlyArray<ReminderSummaryView>;
  readonly outbox: ReadonlyArray<OutboxEntryView>;
  readonly recentItems: ReadonlyArray<InboxItem>;
  readonly calendarEventId: string;
  readonly calendarVisibility: ReturnType<typeof useCalendarVisibility>;
  readonly calendarEvent: CalendarEventItem | null | undefined;
  readonly nowMs: number;
  readonly hiddenAccountIds: ReadonlySet<string>;
  readonly onSearch: (query: string) => Promise<GlobalSearchResponse>;
  readonly onClose: () => void;
  readonly onChangeLook: (patch: Partial<Look>) => void;
  readonly onChangeAppIcon: (icon: AppIconTheme) => void;
  readonly onChangeUnloadOnClose: (next: boolean) => void;
  readonly onChangeLaunchAtLogin: (next: boolean) => void;
  readonly onStayOffline: (next: boolean) => Promise<unknown>;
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
  readonly onOpenSourceSetup: (source: SourceSetupId) => void;
  readonly onSnoozeCurrent: (label: string, wakeAt: number) => void;
}

function OpenModal(props: WorkspaceModalsProps) {
  switch (props.activeModal) {
    case null:
    case "calendar-event":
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
    case "settings":
      return (
        <SettingsModal
          workspaceLoaded={props.workspaceLoaded}
          look={props.look}
          appIcon={props.appIcon}
          unloadOnClose={props.unloadOnClose}
          launchAtLogin={props.launchAtLogin}
          daemonVersion={props.daemonVersion}
          daemonMode={props.daemonMode}
          safety={props.safety}
          sources={props.sources}
          notesCount={props.notes.length}
          remindersCount={props.reminders.length}
          stagedOutboxCount={props.outbox.filter((o) => o.state === "staged_no_send").length}
          onChangeLook={props.onChangeLook}
          onChangeAppIcon={props.onChangeAppIcon}
          onChangeUnloadOnClose={props.onChangeUnloadOnClose}
          onChangeLaunchAtLogin={props.onChangeLaunchAtLogin}
          isStayingOffline={props.isStayingOffline}
          revision={props.revision}
          onStayOffline={props.onStayOffline}
          onChangeSafetyMode={props.onChangeSafetyMode}
          onOpenSourceSetup={props.onOpenSourceSetup}
          onClose={props.onClose}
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
