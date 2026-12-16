import type {
  ActiveModal,
  AgentConnection,
  AppIconTheme,
  AttachedFileItem,
  InboxItem,
  NavSection,
  RsvpStatus,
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
  readonly theme: ThemeId;
  readonly appIcon: AppIconTheme;
  readonly unloadOnClose: boolean;
  readonly launchAtLogin: boolean;
  readonly sources: ReadonlyArray<SourceStatusSummary>;
  readonly allInboxItems: ReadonlyArray<InboxItem>;
  readonly rsvpById: Readonly<Record<string, RsvpStatus>>;
  readonly selectedEventId: string;
  readonly researchAgent?: AgentConnection | undefined;
  readonly onClose: () => void;
  readonly onChangeTheme: (theme: ThemeId) => void;
  readonly onChangeAppIcon: (icon: AppIconTheme) => void;
  readonly onChangeUnloadOnClose: (next: boolean) => void;
  readonly onChangeLaunchAtLogin: (next: boolean) => void;
  readonly onChangeRsvp: (inviteId: string, status: RsvpStatus) => void;
  readonly onJumpTo: (section: NavSection, inboxId?: string) => void;
  readonly onOpenChannel: (channelId: string) => void;
  readonly onOpenCompose: () => void;
  readonly onPostToChannel: (
    channelId: string,
    body: string,
    attachments: ReadonlyArray<AttachedFileItem>,
  ) => void;
  readonly onSaveAgentDraft: (
    target: string,
    subject: string,
    body: string,
    attachments: ReadonlyArray<AttachedFileItem>,
  ) => void;
  readonly onOpenSourceSetup: (source: SourceSetupId) => void;
  readonly onSnoozeCurrent: (detail: string) => void;
  readonly onApproveResearch: () => void;
}

export function WorkspaceModals({
  activeModal,
  theme,
  appIcon,
  unloadOnClose,
  launchAtLogin,
  sources,
  allInboxItems,
  rsvpById,
  selectedEventId,
  researchAgent,
  onClose,
  onChangeTheme,
  onChangeAppIcon,
  onChangeUnloadOnClose,
  onChangeLaunchAtLogin,
  onChangeRsvp,
  onJumpTo,
  onOpenChannel,
  onOpenCompose,
  onPostToChannel,
  onSaveAgentDraft,
  onOpenSourceSetup,
  onSnoozeCurrent,
  onApproveResearch,
}: WorkspaceModalsProps) {
  switch (activeModal) {
    case null:
      return null;
    case "command-palette":
      return (
        <CommandPaletteModal
          allInboxItems={allInboxItems}
          onClose={onClose}
          onJumpTo={onJumpTo}
          onOpenChannel={onOpenChannel}
          onOpenCompose={onOpenCompose}
        />
      );
    case "settings":
      return (
        <SettingsModal
          theme={theme}
          appIcon={appIcon}
          unloadOnClose={unloadOnClose}
          launchAtLogin={launchAtLogin}
          sources={sources}
          onChangeTheme={onChangeTheme}
          onChangeAppIcon={onChangeAppIcon}
          onChangeUnloadOnClose={onChangeUnloadOnClose}
          onChangeLaunchAtLogin={onChangeLaunchAtLogin}
          onOpenSourceSetup={onOpenSourceSetup}
          onClose={onClose}
        />
      );
    case "compose":
      return (
        <ComposeModal
          onPostToChannel={onPostToChannel}
          onSaveAgentDraft={onSaveAgentDraft}
          onClose={onClose}
        />
      );
    case "snooze":
      return (
        <SnoozeModal
          onClose={onClose}
          onPick={(detail) => {
            onSnoozeCurrent(detail);
            onClose();
          }}
        />
      );
    case "calendar-event":
      return (
        <CalendarEventModal
          eventId={selectedEventId}
          rsvpById={rsvpById}
          onChangeRsvp={onChangeRsvp}
          onClose={onClose}
        />
      );
    case "approve-agent":
      return (
        <ApproveAgentModal agent={researchAgent} onApprove={onApproveResearch} onClose={onClose} />
      );
  }
}
