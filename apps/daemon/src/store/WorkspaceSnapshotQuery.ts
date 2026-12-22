// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import type {
  AccountSummary,
  ConfiguredSourceId,
  RsvpStatus,
  SourceConfigMap,
  SystemPermissionsState,
  WorkspaceSnapshot,
} from "@airdust/contracts";

import { getLiveChatUnlockState } from "../adapters/chatSyncCoordinator.ts";
import { discoverMailFolders } from "../adapters/mail/mailFolders.ts";
import { probeFullDiskAccess, resolveCalendarPermission } from "../adapters/permissionsProbe.ts";
import { queryAgents } from "./AgentConnectionQueries.ts";
import { queryAccounts, queryDrafts, querySourceConfigs } from "./AgentDraftQueries.ts";
import { queryCalendarEvents } from "./CalendarQueries.ts";
import { queryChatChannels, queryDirectMessages } from "./ChatQueries.ts";
import { queryInboxItems, queryMailBucketCounts } from "./InboxQueries.ts";
import { queryOnboardingCompleted } from "./OnboardingState.ts";
import { DAY_MS, sqlGet } from "./queryRows.ts";
import { queryContactsAndOutbox, queryNotesAndReminders } from "./SnapshotExtrasQuery.ts";
import { summarizeWorkspaceSources } from "./SourceSummaryQuery.ts";
import type { StoreDb } from "./StoreDb.ts";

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

function queryVisibleCalendarEvents(
  db: DatabaseSync,
  args: {
    readonly accounts: ReadonlyArray<AccountSummary>;
    readonly sourceConfigs: SourceConfigMap;
    readonly mode: "live" | "local-fixtures";
    readonly nowMs: number;
    readonly monthWindow: ReturnType<typeof resolveSnapshotMonthWindow>;
  },
) {
  const { accounts, sourceConfigs, mode, nowMs, monthWindow } = args;
  const enabledTones: Array<"work" | "personal" | "teams"> = [
    ...(sourceConfigs.calendar.cals.work ? (["work"] as const) : []),
    ...(sourceConfigs.calendar.cals.personal ? (["personal"] as const) : []),
    ...(sourceConfigs.calendar.cals.teams ? (["teams"] as const) : []),
  ];
  const liveCalAccounts = accounts.filter((a) => a.source === "calendar");
  const enabledCalAccountIds =
    mode === "live" && liveCalAccounts.length > 0
      ? new Set(liveCalAccounts.filter((a) => a.enabled).map((a) => a.id))
      : undefined;
  return queryCalendarEvents(db, {
    rangeStartMs: monthWindow.rangeStartMs,
    rangeEndMs: monthWindow.rangeEndMs,
    nowMs,
    useUtc: mode === "local-fixtures",
    enabledTones,
    enabledAccountIds: enabledCalAccountIds,
  });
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
  const { notes, reminders } = queryNotesAndReminders(db);
  const { contacts, outbox } = queryContactsAndOutbox(db);
  const { snoozedCount, settledCount } = queryMailBucketCounts(db);
  return {
    notes,
    reminders,
    contacts,
    outbox,
    snoozedCount,
    settledCount,
    totalIndexedItems:
      sqlGet<{ readonly c: number }>(db, `SELECT count(*) AS c FROM items`)?.c ?? 0,
    inboxItems: queryInboxItems(db, { includeSettled: false, accountIds: enabledAccounts }),
    allInboxItems: queryInboxItems(db, { includeSettled: true, accountIds: enabledAccounts }),
    rsvpById: collectRsvpById(calendarEvents),
    channels: queryChatChannels(db),
    directMessages: queryDirectMessages(db, {
      nowMs: options.nowMs,
      useUtc: options.mode === "local-fixtures",
    }),
    drafts: queryDrafts(db),
  };
}

function projectAccountsWithChatLockState(
  db: DatabaseSync,
  mode: "live" | "local-fixtures",
): Array<AccountSummary> {
  const rawAccounts = queryAccounts(db);
  if (mode !== "live") return rawAccounts;
  const chatUnlock = getLiveChatUnlockState();
  return rawAccounts.map((acc) => {
    if (acc.source === "teams") {
      return { ...acc, freshness: chatUnlock.teamsUnlocked ? "live" : "stale" };
    }
    if (acc.source === "slack") {
      return { ...acc, freshness: chatUnlock.slackUnlocked ? "live" : "stale" };
    }
    return acc;
  });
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
  const accounts = projectAccountsWithChatLockState(db, options.mode);
  const sourceConfigs = querySourceConfigs(db);
  const permissions = buildPermissionsState(db, options.mode, accounts, options.liveSync);
  const enabledAccounts = accounts.filter((a) => a.enabled).map((a) => a.id);
  const monthWindow = resolveSnapshotMonthWindow(options.nowMs, options.mode === "local-fixtures");
  const calendarEvents = queryVisibleCalendarEvents(db, {
    accounts,
    sourceConfigs,
    mode: options.mode,
    nowMs: options.nowMs,
    monthWindow,
  });
  const collections = querySnapshotCollections(db, enabledAccounts, calendarEvents, options);
  const mailFolders = listMailFolders(accounts, options.mode, permissions);
  const nextEv = calendarEvents.find((ev) => !ev.past && ev.rsvpStatus !== "declined");
  return {
    daemonVersion: options.daemonVersion,
    mode: options.mode,
    firstSyncPending: options.liveSync?.firstSyncPending ?? false,
    allowSend: store.allowSend,
    allowWriteback: store.allowWriteback,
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
    ...collections,
    nextUpcomingEvent:
      nextEv !== undefined
        ? { title: nextEv.title, timeLabel: nextEv.timeRange.split("–")[0]?.trim() ?? "" }
        : undefined,
  };
}
