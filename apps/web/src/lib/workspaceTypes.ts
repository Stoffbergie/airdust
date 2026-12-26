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
  GlobalSearchResponse,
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
  GlobalSearchResponse,
  HoverPeekView,
  InboxItemKind,
  InboxItemView as InboxItem,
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

/** A page of Settings. Each source has its own page under Sources. */
export type SettingsPage = "look" | "sources" | "mac" | "safety" | ConfiguredSourceId;

export type NavSection = "inbox" | "chats" | "calendar" | "notes" | "reminders" | "agents";

export type SourceSetupId = "welcome" | "permissions" | "choose" | ConfiguredSourceId | "agent";

export type ActiveModal =
  | null
  | "command-palette"
  | "settings"
  | "compose"
  | "unsent"
  | "snooze"
  | "calendar-event";

/** Chat message opened from elsewhere, to be scrolled to and marked in its conversation. */
export interface FocusedChatMessage {
  readonly messageId: string;
  readonly threadParentId: string | null;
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
