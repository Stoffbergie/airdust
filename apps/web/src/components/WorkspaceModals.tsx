import type {
  ActiveModal,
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
  readonly sources: ReadonlyArray<SourceStatusSummary>;
  readonly rsvpStatus: RsvpStatus;
  readonly onClose: () => void;
  readonly onChangeTheme: (theme: ThemeId) => void;
  readonly onChangeRsvp: (status: RsvpStatus) => void;
  readonly onJumpTo: (section: NavSection, inboxId?: string) => void;
  readonly onOpenCompose: () => void;
  readonly onOpenSourceSetup: (source: SourceSetupId) => void;
  readonly onSnoozeCurrent: () => void;
  readonly onApproveResearch: () => void;
}

export function WorkspaceModals({
  activeModal,
  theme,
  sources,
  rsvpStatus,
  onClose,
  onChangeTheme,
  onChangeRsvp,
  onJumpTo,
  onOpenCompose,
  onOpenSourceSetup,
  onSnoozeCurrent,
  onApproveResearch,
}: WorkspaceModalsProps) {
  switch (activeModal) {
    case null:
      return null;
    case "command-palette":
      return (
        <CommandPaletteModal onClose={onClose} onJumpTo={onJumpTo} onOpenCompose={onOpenCompose} />
      );
    case "settings":
      return (
        <SettingsModal
          theme={theme}
          sources={sources}
          onChangeTheme={onChangeTheme}
          onOpenSourceSetup={onOpenSourceSetup}
          onClose={onClose}
        />
      );
    case "compose":
      return <ComposeModal onClose={onClose} />;
    case "snooze":
      return (
        <SnoozeModal
          onClose={onClose}
          onPick={() => {
            onSnoozeCurrent();
            onClose();
          }}
        />
      );
    case "calendar-event":
      return (
        <CalendarEventModal rsvpStatus={rsvpStatus} onChangeRsvp={onChangeRsvp} onClose={onClose} />
      );
    case "approve-agent":
      return <ApproveAgentModal onApprove={onApproveResearch} onClose={onClose} />;
  }
}
