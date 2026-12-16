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
  MailThreadDetail,
  NoteSummaryView,
  OutboxEntryView,
  ReminderSummaryView,
  RsvpHorizonView,
  RsvpStatus,
  SnoozeContextView,
  SourceConfigMap,
  SourceStatusSummary,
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
  MailThreadDetail,
  NoteSummaryView,
  OutboxEntryView,
  ReminderSummaryView,
  RsvpHorizonView,
  RsvpStatus,
  SnoozeContextView,
  SourceConfigMap,
  SourceStatusSummary,
};

export type MailSourceConfig = SourceConfigMap["mail"];
export type TeamsSourceConfig = SourceConfigMap["teams"];
export type CalendarSourceConfig = SourceConfigMap["calendar"];
export type NotesSourceConfig = SourceConfigMap["notes"];
export type RemindersSourceConfig = SourceConfigMap["reminders"];
export type SlackSourceConfig = SourceConfigMap["slack"];

export type ThemeId = "system" | "daylight" | "warm-stone" | "cold-carbon";

export type ResolvedThemeId = Exclude<ThemeId, "system">;

export type AppIconTheme = "cobalt" | "carbon" | "stone";

export type CalendarViewMode = "day" | "3day" | "week";

export type SetupOrigin = "onboarding" | "settings" | "agents";

export type NavSection = "inbox" | "chats" | "calendar" | "agents";

export type SourceSetupId = "choose" | ConfiguredSourceId | "agent";

export type ActiveModal =
  | null
  | "command-palette"
  | "settings"
  | "compose"
  | "snooze"
  | "calendar-event"
  | "approve-agent";

export interface AttachedFileItem {
  readonly id: string;
  readonly name: string;
  readonly size: string;
  readonly file?: File | undefined;
}
