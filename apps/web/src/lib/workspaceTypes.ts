import type { SourceKind } from "@airdust/contracts";

export type ThemeId = "system" | "daylight" | "warm-stone" | "cold-carbon";

export type ResolvedThemeId = Exclude<ThemeId, "system">;

export type AppIconTheme = "cobalt" | "carbon" | "stone";

export type CalendarViewMode = "day" | "week" | "month";

export type SetupOrigin = "onboarding" | "settings" | "agents";

export type NavSection = "inbox" | "chats" | "calendar" | "agents";

export type InboxItemKind = "mail" | "channel" | "calendar" | "agent";

export type InboxGroup = "Today" | "Yesterday" | "Mon 7 Dec";

export type AvatarTint = "a" | "b" | "c" | "d" | "e" | "f" | "g";

export type RsvpStatus = "pending" | "proposed" | "accepted" | "maybe" | "declined";

export type ConfiguredSourceId =
  | Extract<SourceKind, "mail" | "teams" | "calendar" | "slack">
  | "notes"
  | "reminders";

export type SourceSetupId = "choose" | ConfiguredSourceId | "agent";

export type ActiveModal =
  | null
  | "command-palette"
  | "settings"
  | "compose"
  | "snooze"
  | "calendar-event"
  | "approve-agent";

export interface InboxItem {
  readonly id: string;
  readonly kind: InboxItemKind;
  readonly group: InboxGroup;
  readonly sender: string;
  readonly title: string;
  readonly time: string;
  readonly account: string;
  readonly initials?: string;
  readonly tint?: AvatarTint;
  readonly avatarUrl?: string | undefined;
  readonly channelId?: string;
  readonly calendarDay?: string;
  readonly unread: boolean;
  readonly flagged?: boolean;
  readonly cue?: string;
}

export interface AttachedFileItem {
  readonly id: string;
  readonly name: string;
  readonly size: string;
  readonly file?: File | undefined;
}

export interface SentReply {
  readonly id: string;
  readonly author: string;
  readonly time: string;
  readonly body: string;
  readonly account: string;
  readonly recipients?: string | undefined;
}

export interface ChatChannel {
  readonly id: string;
  readonly name: string;
  readonly unread: number;
  readonly topic: string;
}

export interface DirectMessageThread {
  readonly id: string;
  readonly name: string;
  readonly initials: string;
  readonly tint: AvatarTint;
  readonly avatarUrl?: string | undefined;
  readonly preview: string;
  readonly time: string;
}

export interface ChatEntry {
  readonly id: string;
  readonly author: string;
  readonly initials: string;
  readonly tint: AvatarTint;
  readonly avatarUrl?: string | undefined;
  readonly time: string;
  readonly body: string;
  readonly highlighted?: boolean;
  readonly replyCount?: number;
  readonly attachments?: ReadonlyArray<AttachedFileItem> | undefined;
}

export interface CalendarEventItem {
  readonly id: string;
  readonly title: string;
  readonly timeRange: string;
  readonly detail: string;
  readonly dayOfMonth: number;
  readonly startHour: number;
  readonly durationMinutes: number;
  readonly calendarId: "work" | "personal" | "teams";
  readonly inviteId?: string;
  readonly past?: boolean;
  readonly pending?: boolean;
  readonly conflictColumn?: 0 | 1;
}

export interface AgentScopeItem {
  readonly id: string;
  readonly primary: string;
  readonly sourceKind: string;
  readonly accessLabel: string;
  readonly enabled: boolean;
  readonly pendingRequest?: boolean;
  readonly privateLocked?: boolean;
}

export interface AgentActivityEntry {
  readonly id: string;
  readonly description: string;
  readonly time: string;
  readonly targetSection: NavSection;
  readonly targetInboxId?: string;
}

export interface AgentConnection {
  readonly id: string;
  readonly name: string;
  readonly client: string;
  readonly summary: string;
  readonly statusBadge?: string | undefined;
  readonly lastActive?: string | undefined;
  readonly revoked?: boolean | undefined;
  readonly approvedDate: string;
  readonly can: string;
  readonly cannot: string;
  readonly scopes: ReadonlyArray<AgentScopeItem>;
  readonly activity: ReadonlyArray<AgentActivityEntry>;
}

export interface SourceStatusSummary {
  readonly id: ConfiguredSourceId;
  readonly name: string;
  readonly summary: string;
  readonly configured: boolean;
}

export interface MailSourceConfig {
  readonly workEnabled: boolean;
  readonly personalEnabled: boolean;
  readonly startMode: "zero" | "unread";
  readonly hideDock: boolean;
  readonly silenceBanners: boolean;
}

export interface TeamsSourceConfig {
  readonly channels: {
    readonly dms: boolean;
    readonly launch: boolean;
    readonly arch: boolean;
    readonly crit: boolean;
    readonly ops: boolean;
  };
  readonly startMode: "zero" | "unread";
  readonly silenceBanners: boolean;
}

export interface CalendarSourceConfig {
  readonly granted: boolean;
  readonly cals: {
    readonly work: boolean;
    readonly personal: boolean;
    readonly teams: boolean;
  };
  readonly mirrorBusy: boolean;
}

export interface NotesSourceConfig {
  readonly folders: {
    readonly work: boolean;
    readonly meetings: boolean;
    readonly personal: boolean;
  };
  readonly placement: "search" | "sidebar";
}

export interface RemindersSourceConfig {
  readonly granted: boolean;
  readonly lists: {
    readonly work: boolean;
    readonly followups: boolean;
    readonly personal: boolean;
  };
  readonly surfaceInInbox: boolean;
}

export interface SlackSourceConfig {
  readonly connected: boolean;
  readonly channels: {
    readonly dms: boolean;
    readonly engineering: boolean;
    readonly design: boolean;
    readonly general: boolean;
  };
  readonly startMode: "zero" | "unread";
  readonly silenceBanners: boolean;
}

export interface SourceConfigMap {
  readonly mail: MailSourceConfig;
  readonly teams: TeamsSourceConfig;
  readonly calendar: CalendarSourceConfig;
  readonly notes: NotesSourceConfig;
  readonly reminders: RemindersSourceConfig;
  readonly slack: SlackSourceConfig;
}
