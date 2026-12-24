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
import { findNextEvent } from "./calendarDaySlices.ts";
import { queryVisibleCalendarEvents } from "./CalendarViewQuery.ts";
import { queryChatChannels, queryDirectMessages } from "./ChatListQuery.ts";
import { queryInboxItems, queryPutAwayCounts } from "./InboxQueries.ts";
import { queryOnboardingCompleted } from "./OnboardingState.ts";
import { DAY_MS, sqlGet } from "./queryRows.ts";
import {
  queryContactsAndOutbox,
  queryNoteSummaries,
  queryReminderSummaries,
} from "./SnapshotExtrasQuery.ts";
import { summarizeWorkspaceSources } from "./SourceSummaryQuery.ts";
import type { StoreDb } from "./StoreDb.ts";
import { queryUnsentMail } from "./UnsentMailQuery.ts";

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

function querySnapshotCollections(
  db: DatabaseSync,
  enabledAccounts: ReadonlyArray<string>,
  calendarEvents: WorkspaceSnapshot["calendarEvents"],
  options: { readonly mode: "live" | "local-fixtures"; readonly nowMs: number },
) {
  const { contacts, outbox } = queryContactsAndOutbox(db);
  const chatClock = { nowMs: options.nowMs, useUtc: options.mode === "local-fixtures" };
  const { snoozedCount, settledCount } = queryPutAwayCounts(db);
  return {
    notes: queryNoteSummaries(db, options.nowMs),
    reminders: queryReminderSummaries(db, options.nowMs),
    contacts,
    outbox,
    unsentMail: queryUnsentMail(db),
    snoozedCount,
    settledCount,
    totalIndexedItems:
      sqlGet<{ readonly c: number }>(db, `SELECT count(*) AS c FROM items`)?.c ?? 0,
    inboxItems: queryInboxItems(db, {
      accountIds: enabledAccounts,
      skipRepeatedChats: true,
      liveNowMs: options.mode === "live" ? options.nowMs : undefined,
    }),
    rsvpById: collectRsvpById(calendarEvents),
    channels: queryChatChannels(db, chatClock),
    directMessages: queryDirectMessages(db, chatClock),
    drafts: queryDrafts(db),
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
  options: {
    readonly daemonVersion: string;
    readonly mode: "live" | "local-fixtures";
    readonly nowMs: number;
    readonly liveSync: LiveSyncState | undefined;
  },
): WorkspaceSnapshot {
  const { db } = store;
  const accounts = queryAccounts(db);
  const sourceConfigs = querySourceConfigs(db);
  const permissions = buildPermissionsState(db, options.mode, accounts, options.liveSync);
  const enabledAccounts = accounts.filter((a) => a.enabled).map((a) => a.id);
  const monthWindow = resolveSnapshotMonthWindow(options.nowMs, options.mode === "local-fixtures");
  const calendarEvents = queryVisibleCalendarEvents(db, {
    rangeStartMs: monthWindow.rangeStartMs,
    rangeEndMs: monthWindow.rangeEndMs,
    mode: options.mode,
    nowMs: options.nowMs,
  });
  const collections = querySnapshotCollections(db, enabledAccounts, calendarEvents, options);
  const mailFolders = listMailFolders(accounts, options.mode, permissions);
  return {
    daemonVersion: options.daemonVersion,
    mode: options.mode,
    firstSyncPending: options.liveSync?.firstSyncPending ?? false,
    ...store.safety,
    nowMs: options.nowMs,
    todayDayOfMonth: monthWindow.todayDayOfMonth,
    permissions,
    accounts,
    mailFolders,
    sources: summarizeWorkspaceSources({
      configs: sourceConfigs,
      accounts,
      mode: options.mode,
      permissions,
      failingSources: options.liveSync?.failingSources ?? [],
      liveNoteFolders: new Set(collections.notes.map((n) => n.folderName)).size,
      liveReminderLists: new Set(collections.reminders.map((r) => r.listName)).size,
    }),
    sourceConfigs,
    calendarEvents,
    agents: queryAgents(store),
    agentKeyProblem: store.macKeyProblem,
    ...collections,
    nextUpcomingEvent: findNextEvent(
      calendarEvents,
      options.nowMs,
      options.mode === "local-fixtures",
    ),
  };
}
