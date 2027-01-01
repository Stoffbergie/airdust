import type { DatabaseSync } from "node:sqlite";

import type {
  AccountSummary,
  MacAppState,
  ConfiguredSourceId,
  NetworkView,
  RsvpStatus,
  SystemPermissionsState,
  WorkspaceSnapshot,
} from "@airdust/contracts";

import { buildPermissionsState } from "../modules/accounts/store/snapshotPermissions.ts";
import {
  summarizeFolderCounts,
  summarizeWorkspaceSources,
} from "../modules/accounts/store/SourceSummaryQuery.ts";
import { queryAgents } from "../modules/agents/store/AgentConnectionQueries.ts";
import {
  queryAccounts,
  queryDrafts,
  querySourceConfigs,
} from "../modules/agents/store/drafts/AgentDraftQueries.ts";
import { getMailReader } from "../modules/appModules.ts";
import { toWallClock } from "../modules/calendar/store/calendarDaySlices.ts";
import { readEventsOfNow } from "../modules/calendar/store/NextEventQuery.ts";
import { listIncomingCalls } from "../modules/calls/store/incomingCalls.ts";
import { trackChatLists } from "../modules/chat/store/list/trackedChatLists.ts";
import { readFirstReadCounts } from "../modules/firstRun/store/firstReadCounts.ts";
import type { PlacedInboxItem } from "../modules/inbox/store/InboxQueries.ts";
import {
  hasItemFromLater,
  trackInboxCount,
  trackInboxItems,
  trackSettledItems,
} from "../modules/inbox/store/trackedInbox.ts";
import { OWN_NOTES_ACCOUNT_ID } from "../modules/notes/store/OwnNotes.ts";
import { readUnsentItems } from "../modules/outbox/store/OutboxItemsQuery.ts";
import { nextMinuteMs, sqlAll, sqlGet } from "./queryRows.ts";
import {
  queryContacts,
  queryNoteSummaries,
  queryRecentOutbox,
  trackReminders,
} from "./SnapshotExtrasQuery.ts";
import type { SnapshotParts } from "./SnapshotParts.ts";
import type { StoreDb } from "./StoreDb.ts";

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

interface SnapshotOptions {
  readonly daemonVersion: string;
  readonly mode: "live" | "local-fixtures";
  readonly nowMs: number;
  readonly liveSync: LiveSyncState | undefined;
  readonly network: NetworkView;
  readonly appleMail: MacAppState | undefined;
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

function readNotesAndReminders(db: DatabaseSync, options: SnapshotOptions) {
  const { nowMs, parts } = options;
  const inputs = [describeDay(options)];
  return {
    notes: parts.read("notes", nowMs, { inputs, read: () => queryNoteSummaries(db, nowMs) }),
    reminders: parts.readList("reminders", nowMs, {
      inputs,
      list: trackReminders(db, nowMs),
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
  const { channels, directMessages } = trackChatLists(db, clock);
  return {
    channels: parts.readList("channels", nowMs, { inputs: [day], list: channels }),
    directMessages: parts.readList("directMessages", nowMs, {
      inputs: [day],
      list: directMessages,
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
  const liveNowMs = mode === "live" ? nowMs : undefined;
  const changesAtMs = (rows: ReadonlyArray<PlacedInboxItem>) =>
    hasItemFromLater(rows, nowMs) ? nextMinuteMs(nowMs) : Infinity;
  const countOf = (states: ReadonlyArray<string>) => ({
    inputs: [],
    list: trackInboxCount(db, states),
  });
  return {
    openInboxCount: parts.readList("openInboxCount", nowMs, countOf(["open"])),
    unreadInboxCount: parts.readList("unreadInboxCount", nowMs, {
      inputs: [],
      list: trackInboxCount(db, ["open"], { onlyUnread: true }),
    }),
    snoozedCount: parts.readList("snoozedCount", nowMs, countOf(["snoozed"])),
    settledCount: parts.readList("settledCount", nowMs, countOf(["settled", "archived"])),
    inboxItems: parts.readList("inboxItems", nowMs, {
      inputs: [describeDay(options), ...accountIds],
      list: trackInboxItems(db, { accountIds, liveNowMs }),
      changesAtMs,
    }),
    settledChats: parts.readList("settledChats", nowMs, {
      inputs: [describeDay(options), ...accountIds],
      list: trackSettledItems(db, {
        accountIds,
        clock: { nowMs, useUtc: mode === "local-fixtures" },
      }),
      changesAtMs,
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
  return getMailReader().folders.list(new Set(mailAccounts.map((a) => a.id)));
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
    firstReads: onboardingCompleted ? undefined : readFirstReadCounts(),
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
  const permissions = buildPermissionsState(db, mode, accounts, liveSync?.eventKitStatus);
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
    appleMail: options.appleMail,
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
        whatsapp: chats.directMessages.filter((chat) => chat.source === "whatsapp").length,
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
    incomingCalls: listIncomingCalls(db, nowMs),
    ...readEventsOfNow(store, { ...options, day: describeDay(options) }),
  };
}
