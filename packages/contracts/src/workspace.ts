import * as Schema from "effect/Schema";

import {
  AccountSummary,
  MacAppState,
  SourceConfigMap,
  SourceKind,
  SourceStatusSummary,
} from "./accounts.ts";
import {
  AccessRequestView,
  AgentConnectionView,
  AgentDraftDetailView,
  AgentKeyProblem,
} from "./agents.ts";
import { MeetingNowView } from "./calendar.ts";
import { ChatChannelView, DirectMessageView, IncomingCallView } from "./chat.ts";
import {
  AttachmentView,
  AvatarTint,
  InboxItemView,
  MailFolderSummary,
  RsvpStatus,
} from "./inbox.ts";
import { OutboxItemView } from "./outbox.ts";
import { OwnPresenceView } from "./ownPresence.ts";
import { ContactSuggestionView } from "./search.ts";

/** A note in the list, read from Apple Notes or made in Airdust. */
export const NoteSummaryView = Schema.Struct({
  id: Schema.String,
  folderName: Schema.String,
  title: Schema.String,
  snippet: Schema.String,
  updatedAt: Schema.Number,
  updatedTime: Schema.String,
  locked: Schema.Boolean,
  checklistDone: Schema.Number,
  checklistTotal: Schema.Number,
  isFlagged: Schema.Boolean,
  /** Made in Airdust, so it can be changed here. */
  isOwn: Schema.Boolean,
  /** The page that this one is inside of. */
  parentId: Schema.optional(Schema.String),
  /** Counts up through the pages in the order they are shown in. An Apple note has none. */
  order: Schema.optional(Schema.Number),
});
export type NoteSummaryView = typeof NoteSummaryView.Type;

/** A small step of a reminder, kept by Airdust. */
export const ReminderStepView = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  isDone: Schema.Boolean,
});
export type ReminderStepView = typeof ReminderStepView.Type;

/** Reminder item sourced from EventKit + read-only `remindd` enrichment. */
export const ReminderSummaryView = Schema.Struct({
  id: Schema.String,
  listName: Schema.String,
  title: Schema.String,
  notes: Schema.String,
  dueAt: Schema.optional(Schema.Number),
  dueLabel: Schema.optional(Schema.String),
  isAllDay: Schema.Boolean,
  flagged: Schema.Boolean,
  completed: Schema.Boolean,
  completedAt: Schema.optional(Schema.Number),
  tags: Schema.Array(Schema.String),
  sectionName: Schema.optional(Schema.String),
  steps: Schema.Array(ReminderStepView),
});
export type ReminderSummaryView = typeof ReminderSummaryView.Type;

/**
 * What Apple Reminders did with a change. Without `readBack` it does not show the change yet.
 * `removed` is a reminder the person deleted in the meantime.
 */
export const ReminderChangeResult = Schema.Struct({
  state: Schema.Literals(["changed", "needs_access", "removed"]),
  readBack: Schema.optional(
    Schema.Struct({
      isCompleted: Schema.Boolean,
      dueAt: Schema.optional(Schema.Number),
      isAllDay: Schema.Boolean,
    }),
  ),
});
export type ReminderChangeResult = typeof ReminderChangeResult.Type;

/** A reminder that came back because Apple Reminders did not delete it. */
export const FailedReminderRemoval = Schema.Struct({
  title: Schema.String,
  reason: Schema.String,
});
export type FailedReminderRemoval = typeof FailedReminderRemoval.Type;

/** The message or note a reminder was made from, with what is needed to open and answer it. */
export const ReminderOriginView = Schema.Struct({
  targetId: Schema.String,
  source: SourceKind,
  accountId: Schema.String,
  placeName: Schema.String,
  isDirectMessage: Schema.Boolean,
  /** The mail thread it is in. */
  inboxId: Schema.optional(Schema.String),
  channelId: Schema.optional(Schema.String),
  threadParentId: Schema.optional(Schema.String),
  isOwn: Schema.Boolean,
  senderName: Schema.String,
  senderEmail: Schema.String,
  initials: Schema.String,
  tint: AvatarTint,
  avatarUrl: Schema.optional(Schema.String),
  sentAt: Schema.Number,
  text: Schema.String,
  attachments: Schema.Array(AttachmentView),
});
export type ReminderOriginView = typeof ReminderOriginView.Type;

/** Staged no-send outbox record proving safe dry-run execution. */
export const OutboxEntryView = Schema.Struct({
  id: Schema.String,
  kind: Schema.String,
  accountAddress: Schema.String,
  summary: Schema.String,
  state: Schema.Literals([
    "pending_undo",
    "staged_no_send",
    "cancelled",
    "dispatching",
    "confirmed",
    "failed",
    "uncertain",
  ]),
  createdAt: Schema.Number,
  /** When it goes out by itself, as long as it can still be undone. */
  sendsAt: Schema.optional(Schema.Number),
});
export type OutboxEntryView = typeof OutboxEntryView.Type;

/** A mail in the outbox that waits, was held back, failed, or may not have arrived. */
export const UnsentMailView = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(["new", "reply", "agent-draft"]),
  state: Schema.Literals(["waiting", "staged_no_send", "failed", "uncertain"]),
  reason: Schema.optional(Schema.String),
  inboxId: Schema.optional(Schema.String),
  accountAddress: Schema.String,
  recipients: Schema.String,
  subject: Schema.String,
  preview: Schema.String,
});
export type UnsentMailView = typeof UnsentMailView.Type;

/** Real macOS permission and first-run onboarding state reported by `airdustd`. */
export const SystemPermissionsState = Schema.Struct({
  fullDiskAccess: Schema.Literals(["granted", "denied", "not_applicable"]),
  calendar: Schema.Literals(["granted", "denied", "unknown", "not_applicable"]),
  onboardingCompleted: Schema.Boolean,
});
export type SystemPermissionsState = typeof SystemPermissionsState.Type;

/** What Airdust may do outside itself. Each switch is turned on separately. */
export const SafetySwitches = Schema.Struct({
  allowSend: Schema.Boolean,
  allowCalendarChanges: Schema.Boolean,
  allowMailChanges: Schema.Boolean,
  allowReminderChanges: Schema.Boolean,
});
export type SafetySwitches = typeof SafetySwitches.Type;

/** Whether Airdust reaches the internet. While `syncing` it catches up after a time offline. */
export const NetworkView = Schema.Struct({
  state: Schema.Literals(["online", "syncing", "offline"]),
  /** The person chose to be offline, whatever the network does. */
  isStayingOffline: Schema.Boolean,
  lastSyncedAt: Schema.optional(Schema.Number),
  /** When the connection came back, until what happened in the meantime was looked at. */
  backSince: Schema.optional(Schema.Number),
});
export type NetworkView = typeof NetworkView.Type;

/**
 * How many of its emails or chats a source has read, of the ones it found, and how much of its
 * first read is over, from 0 to 1. That read can end before all of them were read.
 */
export const FirstReadCount = Schema.Struct({
  done: Schema.Number,
  total: Schema.Number,
  share: Schema.Number,
});
export type FirstReadCount = typeof FirstReadCount.Type;

/** Full initial workspace snapshot streamed from `airdustd` over RPC/WS. */
export const WorkspaceSnapshot = Schema.Struct({
  daemonVersion: Schema.String,
  /** Only in a build between two versions: how many changes later it is, and its commit. */
  daemonBuild: Schema.optional(Schema.String),
  mode: Schema.Literals(["live", "local-fixtures"]),
  firstSyncPending: Schema.Boolean,
  calendarFirstSyncPending: Schema.optional(Schema.Boolean),
  openInboxCount: Schema.optional(Schema.Number),
  unreadInboxCount: Schema.optional(Schema.Number),
  /** By chat account, and `mail` for all of it. Only until the welcome is over. */
  firstReads: Schema.optional(Schema.Record(Schema.String, FirstReadCount)),
  syncedMailCount: Schema.optional(Schema.Number),
  syncedCalendarEventCount: Schema.optional(Schema.Number),
  ...SafetySwitches.fields,
  network: Schema.optional(NetworkView),
  /** Left out while Airdust does not show others whether the owner is there. */
  ownPresence: Schema.optional(OwnPresenceView),
  /** Left out while no mail is read from Apple Mail. */
  appleMail: Schema.optional(MacAppState),
  nowMs: Schema.Number,
  todayDayOfMonth: Schema.Number,
  permissions: SystemPermissionsState,
  accounts: Schema.Array(AccountSummary),
  mailFolders: Schema.Array(MailFolderSummary),
  snoozedCount: Schema.Number,
  settledCount: Schema.Number,
  sources: Schema.Array(SourceStatusSummary),
  sourceConfigs: SourceConfigMap,
  inboxItems: Schema.Array(InboxItemView),
  /** The chats that are not in the inbox, the one that was last written in first. */
  settledChats: Schema.optional(Schema.Array(InboxItemView)),
  rsvpById: Schema.Record(Schema.String, RsvpStatus),
  channels: Schema.Array(ChatChannelView),
  directMessages: Schema.Array(DirectMessageView),
  agents: Schema.Array(AgentConnectionView),
  agentKeyProblem: Schema.optional(AgentKeyProblem),
  accessRequests: Schema.optional(Schema.Array(AccessRequestView)),
  drafts: Schema.Array(AgentDraftDetailView),
  notes: Schema.Array(NoteSummaryView),
  reminders: Schema.Array(ReminderSummaryView),
  contacts: Schema.Array(ContactSuggestionView),
  outbox: Schema.Array(OutboxEntryView),
  unsentMail: Schema.optional(Schema.Array(UnsentMailView)),
  outboxItems: Schema.optional(Schema.Array(OutboxItemView)),
  incomingCalls: Schema.optional(Schema.Array(IncomingCallView)),
  meetingsNow: Schema.optional(Schema.Array(MeetingNowView)),
  nextUpcomingEvent: Schema.optional(
    Schema.Struct({
      eventId: Schema.String,
      id: Schema.String,
      accountId: Schema.String,
      title: Schema.String,
      /** Who it is with and how long it takes. */
      note: Schema.String,
      timeLabel: Schema.String,
      startAt: Schema.Number,
      endAt: Schema.Number,
      joinUrl: Schema.optional(Schema.String),
    }),
  ),
});
export type WorkspaceSnapshot = typeof WorkspaceSnapshot.Type;

/** Rows of a list in a snapshot: a stretch of the rows that the window holds, or new ones. */
export type SnapshotRowRun =
  | { readonly heldFrom: number; readonly heldTo: number }
  | { readonly rows: ReadonlyArray<unknown> };

/**
 * Answer to `workspace.snapshot` for a window that sent the `heldTags` of the parts it has. A part
 * with a tag that is not in `changed` or `changedRows` is still the one the window holds.
 */
export interface WorkspaceSnapshotUpdate {
  readonly tags: Readonly<Record<string, string>>;
  readonly changed: Partial<WorkspaceSnapshot>;
  /** Lists put together from the rows the window holds, only for one that sent `canTakeRows`. */
  readonly changedRows: Readonly<Record<string, ReadonlyArray<SnapshotRowRun>>>;
}

/** Wire RPC envelope sent from client-runtime to `airdustd`. */
export const DaemonRpcRequest = Schema.Struct({
  method: Schema.NonEmptyString,
  params: Schema.Unknown,
});
export type DaemonRpcRequest = typeof DaemonRpcRequest.Type;

/** Wire push notification emitted over WebSocket whenever store state mutates. */
export const DaemonPushEvent = Schema.Struct({
  type: Schema.Literals(["workspace_changed", "outbox_updated", "sync_notice"]),
  rev: Schema.Number,
  detail: Schema.optional(Schema.String),
});
export type DaemonPushEvent = typeof DaemonPushEvent.Type;
