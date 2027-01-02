import type {
  AccountSummary,
  AgentConnectionView,
  AgentDraftDetailView,
  AvatarTint,
  CalendarEventMutationInput,
  CalendarEventView,
  CalendarTone,
  ChannelDetailsView,
  ChatChannelView,
  ChatMessageView,
  ConfiguredSourceId,
  ContactSuggestionView,
  DirectMessageView,
  HoverPeekView,
  InboxItemKind,
  InboxItemView,
  MailFolderKind,
  MailFolderSummary,
  MailThreadDetail,
  NoteSummaryView,
  ReminderSummaryView,
  RsvpHorizonView,
  RsvpStatus,
  SourceConfigMap,
  SourceStatusSummary,
  SystemPermissionsState,
} from "@airdust/contracts";

export type {
  AccountSummary,
  AgentConnectionView as AgentConnection,
  AgentDraftDetailView,
  AvatarTint,
  CalendarEventMutationInput,
  CalendarEventView as CalendarEventItem,
  CalendarTone,
  ChannelDetailsView,
  ChatChannelView as ChatChannel,
  ChatMessageView as ChatEntry,
  ConfiguredSourceId,
  ContactSuggestionView,
  DirectMessageView as DirectMessageThread,
  HoverPeekView,
  InboxItemKind,
  MailFolderKind,
  MailFolderSummary,
  MailThreadDetail,
  NoteSummaryView,
  ReminderSummaryView,
  RsvpHorizonView,
  RsvpStatus,
  SourceConfigMap,
  SourceStatusSummary,
  SystemPermissionsState,
};

/** A row of the inbox. That of a chat also stands for what an agent drafted there. */
export interface InboxItem extends InboxItemView {
  readonly draftId?: string;
  readonly draftText?: string;
  /** Set when a search found it by somebody in it, whom its text then names. */
  readonly isFoundByPerson?: boolean;
}

export type MailSourceConfig = SourceConfigMap["mail"];
export type TeamsSourceConfig = SourceConfigMap["teams"];
export type CalendarSourceConfig = SourceConfigMap["calendar"];
export type NotesSourceConfig = SourceConfigMap["notes"];
export type RemindersSourceConfig = SourceConfigMap["reminders"];
export type SlackSourceConfig = SourceConfigMap["slack"];

export type ThemeId = "plain" | "sky" | "garden" | "dusk" | "deep";

export type Appearance = "auto" | "light" | "dark";

export type AppIconTheme = "cobalt" | "carbon" | "stone";

export type CalendarViewMode = "day" | "work-week" | "week";

export type SetupOrigin = "onboarding" | "agents";

/** A page of Settings. Each app has its own page. */
export type SettingsPage =
  | "general"
  | "look"
  | "notifications"
  | "replies"
  | "offline"
  | "agents"
  | ConfiguredSourceId;

export type NavSection =
  | "inbox"
  | "chats"
  | "calendar"
  | "notes"
  | "reminders"
  | "outbox"
  | "back-online";

/** What can be gone to from elsewhere. The agents have a page in Settings. */
export type JumpPlace = NavSection | "agents";

/** Opens a section, and in it one item, conversation or thread reply. */
export type JumpTo = (
  section: JumpPlace,
  targetId?: string,
  channelId?: string,
  threadParentId?: string,
) => void;

export type SourceSetupId = "welcome" | "permissions" | "choose" | ConfiguredSourceId | "agent";

export type ActiveModal = null | "command-palette" | "settings" | "snooze" | "calendar-event";

/** Someone in a chat account, to start a message to. */
export interface NewChatPersonRef {
  readonly accountId: string;
  readonly personId: string;
}

/** Chat message opened from elsewhere, to be scrolled to and marked in its conversation. */
export interface FocusedChatMessage {
  readonly messageId: string;
  readonly threadParentId: string | null;
  /** True for one that is only scrolled to. */
  readonly isUnmarked?: boolean | undefined;
  /** True when the end of its conversation is shown instead of the message itself. */
  readonly opensAtEnd?: boolean | undefined;
}

export interface MailFolderSelection {
  readonly role: MailFolderKind;
  readonly label: string;
  readonly accountId?: string | undefined;
  readonly folderId?: string | undefined;
}

export interface AttachedFileItem {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
}
