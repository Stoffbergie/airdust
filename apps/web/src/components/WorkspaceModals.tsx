import type {
  AccountSummary,
  ActiveModal,
  AgentConnection,
  AppIconTheme,
  AttachedFileItem,
  CalendarEventItem,
  CalendarEventMutationInput,
  ChatChannel,
  ContactSuggestionView,
  GlobalSearchResponse,
  InboxItem,
  NavSection,
  NoteSummaryView,
  OutboxEntryView,
  ReminderSummaryView,
  RsvpStatus,
  SnoozeContextView,
  SourceSetupId,
  SourceStatusSummary,
  ThemeId,
} from "../lib/workspaceTypes.ts";
import { ApproveAgentModal } from "./ApproveAgentModal.tsx";
import { CalendarEventModal } from "./CalendarEventModal.tsx";
import { CommandPaletteModal } from "./CommandPaletteModal.tsx";
import { ComposeModal } from "./ComposeModal.tsx";
import { SettingsModal } from "./SettingsModal.tsx";
import { SnoozeModal } from "./SnoozeModal.tsx";

interface WorkspaceModalsProps {
  readonly activeModal: ActiveModal;
  readonly workspaceLoaded: boolean;
  readonly theme: ThemeId;
  readonly appIcon: AppIconTheme;
  readonly unloadOnClose: boolean;
  readonly launchAtLogin: boolean;
  readonly daemonVersion: string;
  readonly daemonMode: "live" | "local-fixtures";
  readonly allowSend: boolean;
  readonly allowWriteback: boolean;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly contacts: ReadonlyArray<ContactSuggestionView>;
  readonly sources: ReadonlyArray<SourceStatusSummary>;
  readonly notes: ReadonlyArray<NoteSummaryView>;
  readonly reminders: ReadonlyArray<ReminderSummaryView>;
  readonly outbox: ReadonlyArray<OutboxEntryView>;
  readonly allInboxItems: ReadonlyArray<InboxItem>;
  readonly calendarEvents: ReadonlyArray<CalendarEventItem>;
  readonly nowMs: number;
  readonly rsvpById: Readonly<Record<string, RsvpStatus>>;
  readonly selectedEventId: string;
  readonly snoozeContext: SnoozeContextView | null;
  readonly researchAgent?: AgentConnection | undefined;
  readonly onSearch: (query: string) => Promise<GlobalSearchResponse>;
  readonly onClose: () => void;
  readonly onChangeTheme: (theme: ThemeId) => void;
  readonly onChangeAppIcon: (icon: AppIconTheme) => void;
  readonly onChangeUnloadOnClose: (next: boolean) => void;
  readonly onChangeLaunchAtLogin: (next: boolean) => void;
  readonly onChangeSafetyMode: (patch: {
    readonly allowSend?: boolean | undefined;
    readonly allowWriteback?: boolean | undefined;
  }) => Promise<boolean>;
  readonly onChangeRsvp: (inviteId: string, status: RsvpStatus) => void;
  readonly onSaveCalendarEvent: (input: CalendarEventMutationInput) => void;
  readonly onDeleteCalendarEvent: (eventId: string) => void;
  readonly onJumpTo: (section: NavSection, inboxId?: string, channelId?: string) => void;
  readonly onOpenChannel: (channelId: string) => void;
  readonly onOpenCompose: () => void;
  readonly onStageEmail: (input: {
    readonly accountAddress: string;
    readonly target: string;
    readonly subject: string;
    readonly body: string;
    readonly attachments: ReadonlyArray<AttachedFileItem>;
  }) => Promise<boolean>;
  readonly onOpenSourceSetup: (source: SourceSetupId) => void;
  readonly onSnoozeCurrent: (detail: string, wakeAt?: number) => void;
  readonly onApproveAgent: (agentId: string) => Promise<boolean>;
}

/** Modal host connecting all overlays to live `airdustd` RPC queries and mutations. */
export function WorkspaceModals(props: WorkspaceModalsProps) {
  const selectedEvent = props.calendarEvents.find((ev) => ev.id === props.selectedEventId);

  switch (props.activeModal) {
    case null:
      return null;
    case "command-palette":
      return (
        <CommandPaletteModal
          allInboxItems={props.allInboxItems}
          channels={props.channels}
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
          theme={props.theme}
          appIcon={props.appIcon}
          unloadOnClose={props.unloadOnClose}
          launchAtLogin={props.launchAtLogin}
          daemonVersion={props.daemonVersion}
          daemonMode={props.daemonMode}
          allowSend={props.allowSend}
          allowWriteback={props.allowWriteback}
          sources={props.sources}
          notesCount={props.notes.length}
          remindersCount={props.reminders.length}
          stagedOutboxCount={props.outbox.filter((o) => o.state === "staged_no_send").length}
          onChangeTheme={props.onChangeTheme}
          onChangeAppIcon={props.onChangeAppIcon}
          onChangeUnloadOnClose={props.onChangeUnloadOnClose}
          onChangeLaunchAtLogin={props.onChangeLaunchAtLogin}
          onChangeSafetyMode={props.onChangeSafetyMode}
          onOpenSourceSetup={props.onOpenSourceSetup}
          onClose={props.onClose}
        />
      );
    case "compose":
      return (
        <ComposeModal
          daemonMode={props.daemonMode}
          accounts={props.accounts}
          contacts={props.contacts}
          onStageEmail={props.onStageEmail}
          onClose={props.onClose}
        />
      );
    case "snooze":
      return (
        <SnoozeModal
          context={props.snoozeContext}
          nowMs={props.nowMs}
          onClose={props.onClose}
          onPick={(detail, wakeAt) => {
            props.onSnoozeCurrent(detail, wakeAt);
            props.onClose();
          }}
        />
      );
    case "calendar-event":
      return (
        <CalendarEventModal
          event={selectedEvent}
          rsvpById={props.rsvpById}
          onChangeRsvp={props.onChangeRsvp}
          onSaveEvent={props.onSaveCalendarEvent}
          onDeleteEvent={props.onDeleteCalendarEvent}
          onClose={props.onClose}
        />
      );
    case "approve-agent":
      return (
        <ApproveAgentModal
          agent={props.researchAgent}
          onApprove={props.onApproveAgent}
          onClose={props.onClose}
        />
      );
  }
}
