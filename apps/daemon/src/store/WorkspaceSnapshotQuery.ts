// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import type {
  AccountSummary,
  ConfiguredSourceId,
  RsvpStatus,
  SystemPermissionsState,
  WorkspaceSnapshot,
} from "@airdust/contracts";

import { discoverMailFolders } from "../adapters/mail/mailFolders.ts";
import { probeFullDiskAccess, resolveCalendarPermission } from "../adapters/permissionsProbe.ts";
import { queryAgents } from "./AgentConnectionQueries.ts";
import { queryAccounts, queryDrafts, querySourceConfigs } from "./AgentDraftQueries.ts";
import { findNextEvent, toWallClock } from "./calendarDaySlices.ts";
import { queryVisibleCalendarEvents } from "./CalendarViewQuery.ts";
import { queryChatChannels, queryDirectMessages } from "./ChatListQuery.ts";
import { queryInboxItems, queryPutAwayCounts } from "./InboxQueries.ts";
import { queryOnboardingCompleted } from "./OnboardingState.ts";
import { describeAllPresence } from "./peoplePresence.ts";
import { DAY_MS, sqlGet } from "./queryRows.ts";
import {
  queryContacts,
  queryNoteSummaries,
  queryRecentOutbox,
  queryReminderSummaries,
} from "./SnapshotExtrasQuery.ts";
import type { SnapshotParts } from "./SnapshotParts.ts";
import { summarizeWorkspaceSources } from "./SourceSummaryQuery.ts";
import type { StoreDb } from "./StoreDb.ts";
import { queryUnsentMail } from "./UnsentMailQuery.ts";

const MINUTE_MS = 60_000;

/** What the live sync engine currently knows, projected into the snapshot. */
export interface LiveSyncState {
  readonly eventKitStatus: "unknown" | "granted" | "denied";
  readonly firstSyncPending: boolean;
  readonly failingSources: ReadonlyArray<ConfiguredSourceId>;
}

function collectRsvpById(
  calendarEvents: ReadonlyArray<WorkspaceSnapshot["calendarEvents"][number]>,
): Record<string, RsvpStatus> {
  const rsvpById: Record<string, RsvpStatus> = {};
  for (const ev of calendarEvents) {
    if (ev.inviteId !== undefined) rsvpById[ev.inviteId] = ev.rsvpStatus;
  }
  return rsvpById;
}

function resolveSnapshotMonthWindow(nowMs: number, useUtc: boolean) {
  const nowDate = new Date(nowMs);
  const year = useUtc ? nowDate.getUTCFullYear() : nowDate.getFullYear();
  const monthIndex = useUtc ? nowDate.getUTCMonth() : nowDate.getMonth();
  const monthStartMs = useUtc
    ? Date.UTC(year, monthIndex, 1)
    : new Date(year, monthIndex, 1).getTime();
  const monthEndMs = useUtc
    ? Date.UTC(year, monthIndex + 1, 1)
    : new Date(year, monthIndex + 1, 1).getTime();
  return {
    rangeStartMs: monthStartMs - 7 * DAY_MS,
    rangeEndMs: monthEndMs + 14 * DAY_MS,
    todayDayOfMonth: useUtc ? nowDate.getUTCDate() : nowDate.getDate(),
  };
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

function readCalendarEvents(
  db: DatabaseSync,
  options: SnapshotOptions,
  range: { readonly rangeStartMs: number; readonly rangeEndMs: number },
): WorkspaceSnapshot["calendarEvents"] {
  const { mode, nowMs, parts } = options;
  return parts.read("calendarEvents", nowMs, {
    inputs: [describeDay(options)],
    read: () => queryVisibleCalendarEvents(db, { ...range, mode, nowMs }),
    changesAtMs: (events) =>
      findFirstAfter(
        nowMs,
        events.map((event) => event.endAt + 1),
      ),
  });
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
  return {
    channels: parts.read("channels", nowMs, {
      inputs: [day],
      read: () => queryChatChannels(db, clock),
    }),
    directMessages: parts.read("directMessages", nowMs, {
      inputs: [day, describeAllPresence()],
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
    ...queryPutAwayCounts(db),
    inboxItems: parts.read("inboxItems", nowMs, {
      inputs: [describeDay(options), describeAllPresence(), ...accountIds],
      read: () =>
        queryInboxItems(db, {
          accountIds,
          skipRepeatedChats: true,
          liveNowMs: mode === "live" ? nowMs : undefined,
        }),
      changesAtMs: (items) =>
        items.some((item) => item.arrivedAt > nowMs) ? nextMinuteMs(nowMs) : Infinity,
    }),
  };
}

function readContactsAndDrafts(db: DatabaseSync, { nowMs, parts }: SnapshotOptions) {
  return {
    contacts: parts.read("contacts", nowMs, { inputs: [], read: () => queryContacts(db) }),
    drafts: parts.read("drafts", nowMs, { inputs: [], read: () => queryDrafts(db) }),
    outbox: queryRecentOutbox(db),
    unsentMail: queryUnsentMail(db),
    totalIndexedItems:
      sqlGet<{ readonly c: number }>(db, `SELECT count(*) AS c FROM items`)?.c ?? 0,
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
  const { todayDayOfMonth, ...range } = resolveSnapshotMonthWindow(
    nowMs,
    mode === "local-fixtures",
  );
  const calendarEvents = readCalendarEvents(db, options, range);
  const { notes, reminders } = readNotesAndReminders(db, options);
  return {
    daemonVersion: options.daemonVersion,
    mode,
    firstSyncPending: liveSync?.firstSyncPending ?? false,
    ...store.safety,
    nowMs,
    todayDayOfMonth,
    permissions,
    accounts,
    mailFolders: parts.read("mailFolders", nowMs, {
      inputs: [String(nowMs)],
      read: () => listMailFolders(accounts, mode, permissions),
    }),
    sources: summarizeWorkspaceSources({
      configs: sourceConfigs,
      accounts,
      mode,
      permissions,
      failingSources: liveSync?.failingSources ?? [],
      liveNoteFolders: new Set(notes.map((n) => n.folderName)).size,
      liveReminderLists: new Set(reminders.map((r) => r.listName)).size,
    }),
    sourceConfigs,
    calendarEvents,
    rsvpById: collectRsvpById(calendarEvents),
    agents: queryAgents(store),
    agentKeyProblem: store.macKeyProblem,
    notes,
    reminders,
    ...readChatLists(db, options),
    ...readInbox(db, accounts, options),
    ...readContactsAndDrafts(db, options),
    nextUpcomingEvent: findNextEvent(calendarEvents, nowMs, mode === "local-fixtures"),
  };
}
