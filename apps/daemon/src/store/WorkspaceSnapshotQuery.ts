import type { DatabaseSync } from "node:sqlite";

import type {
  AccountSummary,
  ConfiguredSourceId,
  NetworkView,
  RsvpStatus,
  SystemPermissionsState,
  WorkspaceSnapshot,
} from "@airdust/contracts";

import { discoverMailFolders } from "../adapters/mail/mailFolders.ts";
import { probeFullDiskAccess, resolveCalendarPermission } from "../adapters/permissionsProbe.ts";
import { queryAgents } from "./AgentConnectionQueries.ts";
import { queryAccounts, queryDrafts, querySourceConfigs } from "./AgentDraftQueries.ts";
import { toWallClock } from "./calendarDaySlices.ts";
import { describeChatInboxRows, queryChatChannels, queryDirectMessages } from "./ChatListQuery.ts";
import { KINDS_DATED_BY_ARRIVAL, queryInboxCount, queryInboxItems } from "./InboxQueries.ts";
import { queryNextEvent } from "./NextEventQuery.ts";
import { queryOnboardingCompleted } from "./OnboardingState.ts";
import { readUnsentItems } from "./OutboxItemsQuery.ts";
import { OWN_NOTES_ACCOUNT_ID } from "./OwnNotes.ts";
import { describeAllPresence } from "./peoplePresence.ts";
import { sqlAll, sqlGet } from "./queryRows.ts";
import {
  queryContacts,
  queryNoteSummaries,
  queryRecentOutbox,
  queryReminderSummaries,
} from "./SnapshotExtrasQuery.ts";
import type { SnapshotParts } from "./SnapshotParts.ts";
import { summarizeFolderCounts, summarizeWorkspaceSources } from "./SourceSummaryQuery.ts";
import type { StoreDb } from "./StoreDb.ts";

const MINUTE_MS = 60_000;

/** What the live sync engine currently knows, projected into the snapshot. */
export interface LiveSyncState {
  readonly eventKitStatus: "unknown" | "granted" | "denied" | "not_asked";
  readonly firstSyncPending: boolean;
  readonly calendarFirstSyncPending?: boolean | undefined;
  readonly failingSources: ReadonlyArray<ConfiguredSourceId>;
}

/** The answer to each invite. One given on any copy goes before a copy that still waits. */
function queryRsvpById(db: DatabaseSync): Record<string, RsvpStatus> {
  const invites = sqlAll<{ readonly invite_id: string; readonly rsvp_status: RsvpStatus }>(
    db,
    `SELECT invite_id, rsvp_status FROM calendar_events WHERE invite_id > ''
     ORDER BY rsvp_status <> 'pending'`,
  );
  return Object.fromEntries(invites.map((invite) => [invite.invite_id, invite.rsvp_status]));
}

function buildPermissionsState(
  db: DatabaseSync,
  mode: "live" | "local-fixtures",
  accounts: ReadonlyArray<AccountSummary>,
  liveSync: LiveSyncState | undefined,
): SystemPermissionsState {
  return {
    fullDiskAccess: probeFullDiskAccess(mode),
    calendar: resolveCalendarPermission(mode, accounts, liveSync?.eventKitStatus ?? "unknown"),
    onboardingCompleted: queryOnboardingCompleted(db, mode),
  };
}

interface SnapshotOptions {
  readonly daemonVersion: string;
  readonly mode: "live" | "local-fixtures";
  readonly nowMs: number;
  readonly liveSync: LiveSyncState | undefined;
  readonly network: NetworkView;
  readonly parts: SnapshotParts;
}

/** What labels such as "Today" and "Yesterday" depend on. */
function describeDay({ mode, nowMs }: SnapshotOptions): string {
  const { dateKey } = toWallClock(nowMs, mode === "local-fixtures");
  return `${dateKey} ${process.env["TZ"] ?? ""}`;
}

function findFirstAfter(nowMs: number, times: ReadonlyArray<number>): number {
  return Math.min(...times.filter((time) => time > nowMs));
}

/** A row dated ahead of this Mac's clock shows the time it is now. */
function nextMinuteMs(nowMs: number): number {
  return (Math.floor(nowMs / MINUTE_MS) + 1) * MINUTE_MS;
}

function readNotesAndReminders(db: DatabaseSync, options: SnapshotOptions) {
  const { nowMs, parts } = options;
  const inputs = [describeDay(options)];
  return {
    notes: parts.read("notes", nowMs, { inputs, read: () => queryNoteSummaries(db, nowMs) }),
    reminders: parts.read("reminders", nowMs, {
      inputs,
      read: () => queryReminderSummaries(db, nowMs),
      changesAtMs: (reminders) =>
        findFirstAfter(
          nowMs,
          reminders.map((reminder) => reminder.dueAt ?? 0),
        ),
    }),
  };
}

function readChatLists(db: DatabaseSync, options: SnapshotOptions) {
  const { mode, nowMs, parts } = options;
  const clock = { nowMs, useUtc: mode === "local-fixtures" };
  const day = describeDay(options);
  const inboxRows = describeChatInboxRows(db);
  return {
    channels: parts.read("channels", nowMs, {
      inputs: [day, inboxRows],
      tableInInputs: "inbox_items",
      read: () => queryChatChannels(db, clock),
    }),
    directMessages: parts.read("directMessages", nowMs, {
      inputs: [day, describeAllPresence(), inboxRows],
      tableInInputs: "inbox_items",
      read: () => queryDirectMessages(db, clock),
    }),
  };
}

function readInbox(
  db: DatabaseSync,
  accounts: ReadonlyArray<AccountSummary>,
  options: SnapshotOptions,
) {
  const { mode, nowMs, parts } = options;
  const accountIds = accounts.filter((account) => account.enabled).map((account) => account.id);
  return {
    snoozedCount: parts.read("snoozedCount", nowMs, {
      inputs: [],
      read: () => queryInboxCount(db, ["snoozed"]),
    }),
    settledCount: parts.read("settledCount", nowMs, {
      inputs: [],
      read: () => queryInboxCount(db, ["settled", "archived"]),
    }),
    inboxItems: parts.read("inboxItems", nowMs, {
      inputs: [describeDay(options), describeAllPresence(), ...accountIds],
      read: () =>
        queryInboxItems(db, {
          accountIds,
          skipHiddenChats: true,
          skipRepeatedChats: true,
          liveNowMs: mode === "live" ? nowMs : undefined,
        }),
      changesAtMs: (items) =>
        items.some((item) => KINDS_DATED_BY_ARRIVAL.has(item.kind) && item.arrivedAt > nowMs)
          ? nextMinuteMs(nowMs)
          : Infinity,
    }),
  };
}

function readContactsAndDrafts(db: DatabaseSync, { nowMs, parts }: SnapshotOptions) {
  return {
    contacts: parts.read("contacts", nowMs, { inputs: [], read: () => queryContacts(db) }),
    drafts: parts.read("drafts", nowMs, { inputs: [], read: () => queryDrafts(db) }),
    outbox: queryRecentOutbox(db),
    ...readUnsentItems(db, parts, nowMs),
  };
}

function listMailFolders(
  accounts: ReadonlyArray<AccountSummary>,
  mode: "live" | "local-fixtures",
  permissions: SystemPermissionsState,
): WorkspaceSnapshot["mailFolders"] {
  if (mode !== "live" || permissions.fullDiskAccess === "denied") return [];
  const mailAccounts = accounts.filter((a) => a.source === "mail" && a.enabled);
  return discoverMailFolders(undefined, new Set(mailAccounts.map((a) => a.id)));
}

function readNextUpcomingEvent(db: DatabaseSync, options: SnapshotOptions) {
  const { nowMs, parts } = options;
  return parts.read("nextUpcomingEvent", nowMs, {
    inputs: [describeDay(options)],
    read: () => queryNextEvent(db, options),
    changesAtMs: (next) => {
      const marks = [nextMinuteMs(nowMs), next?.startAt, next?.endAt].filter(
        (ms): ms is number => ms !== undefined && ms > nowMs,
      );
      return Math.min(...marks);
    },
  });
}

function querySyncedMailCount(db: DatabaseSync): number {
  return (
    sqlGet<{ readonly c: number }>(
      db,
      `SELECT count(*) AS c FROM (
         SELECT 1
         FROM items i
         JOIN accounts a ON a.id = i.account_id AND a.enabled = 1
         WHERE i.source = 'mail' AND i.kind = 'mail'
         GROUP BY i.account_id, i.global_key, lower(i.sender_email), i.created_at
       )`,
    )?.c ?? 0
  );
}

function querySyncedCalendarEventCount(db: DatabaseSync): number {
  return (
    sqlGet<{ readonly c: number }>(
      db,
      `SELECT count(*) AS c FROM (
         SELECT 1
         FROM calendar_events e
         JOIN accounts a ON a.id = e.account_id AND a.enabled = 1
         WHERE a.source = 'calendar'
         GROUP BY
           CASE WHEN e.ical_uid IS NOT NULL AND e.ical_uid != '' THEN e.ical_uid ELSE e.id END,
           CASE WHEN e.ical_uid IS NOT NULL AND e.ical_uid != '' THEN e.occurrence_key ELSE '' END
       )`,
    )?.c ?? 0
  );
}

function readSyncedCounts(
  db: DatabaseSync,
  options: SnapshotOptions,
  onboardingCompleted: boolean,
) {
  const { nowMs, parts } = options;
  return {
    openInboxCount: parts.read("openInboxCount", nowMs, {
      inputs: [],
      read: () => queryInboxCount(db, ["open"]),
    }),
    syncedMailCount: onboardingCompleted
      ? undefined
      : parts.read("syncedMailCount", nowMs, {
          inputs: [],
          read: () => querySyncedMailCount(db),
        }),
    syncedCalendarEventCount: onboardingCompleted
      ? undefined
      : parts.read("syncedCalendarEventCount", nowMs, {
          inputs: [],
          read: () => querySyncedCalendarEventCount(db),
        }),
  };
}

/** Reads complete workspace snapshot served by `airdustd` to `apps/web`. */
export function queryWorkspaceSnapshot(
  store: StoreDb,
  options: SnapshotOptions,
): WorkspaceSnapshot {
  const { db } = store;
  const { mode, nowMs, liveSync, parts } = options;
  const accounts = parts.read("accounts", nowMs, { inputs: [], read: () => queryAccounts(db) });
  const sourceConfigs = querySourceConfigs(db);
  const permissions = buildPermissionsState(db, mode, accounts, liveSync);
  const { notes, reminders } = readNotesAndReminders(db, options);
  const chats = readChatLists(db, options);
  return {
    daemonVersion: options.daemonVersion,
    mode,
    firstSyncPending: liveSync?.firstSyncPending ?? false,
    calendarFirstSyncPending: liveSync?.calendarFirstSyncPending ?? false,
    ...readSyncedCounts(db, options, permissions.onboardingCompleted),
    ...store.safety,
    network: options.network,
    nowMs,
    todayDayOfMonth: toWallClock(nowMs, mode === "local-fixtures").day,
    permissions,
    accounts,
    mailFolders: parts.read("mailFolders", nowMs, {
      inputs: [String(nowMs)],
      read: () => listMailFolders(accounts, mode, permissions),
    }),
    sources: summarizeWorkspaceSources({
      configs: sourceConfigs,
      accounts: accounts.filter((account) => account.id !== OWN_NOTES_ACCOUNT_ID),
      mode,
      permissions,
      calendarStatus: liveSync?.eventKitStatus ?? "unknown",
      failingSources: liveSync?.failingSources ?? [],
      ...summarizeFolderCounts(db, {
        configs: sourceConfigs,
        isFixture: mode === "local-fixtures",
        notes,
        reminders,
      }),
      channelCounts: {
        teams: chats.channels.filter((channel) => channel.source === "teams").length,
        slack: chats.channels.filter((channel) => channel.source === "slack").length,
      },
    }),
    sourceConfigs,
    rsvpById: parts.read("rsvpById", nowMs, { inputs: [], read: () => queryRsvpById(db) }),
    agents: queryAgents(store),
    agentKeyProblem: store.macKeyProblem,
    notes,
    reminders,
    ...chats,
    ...readInbox(db, accounts, options),
    ...readContactsAndDrafts(db, options),
    nextUpcomingEvent: readNextUpcomingEvent(db, options),
  };
}
