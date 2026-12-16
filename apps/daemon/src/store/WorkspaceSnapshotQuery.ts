// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import type {
  AccountSummary,
  AdapterFreshness,
  RsvpStatus,
  SourceConfigMap,
  SourceKind,
  SourceStatusSummary,
  WorkspaceSnapshot,
} from "@airdust/contracts";

import {
  queryAccounts,
  queryAgents,
  queryDrafts,
  querySourceConfigs,
} from "./AgentDraftQueries.ts";
import { queryCalendarEvents } from "./CalendarQueries.ts";
import { queryChatChannels, queryDirectMessages } from "./ChatQueries.ts";
import { queryInboxItems } from "./InboxQueries.ts";
import { DAY_MS, sqlGet } from "./queryRows.ts";
import { queryContactsAndOutbox, queryNotesAndReminders } from "./SnapshotExtrasQuery.ts";

function countEnabled(flags: ReadonlyArray<boolean>): number {
  return flags.filter(Boolean).length;
}

function plural(n: number, singular: string): string {
  return `${String(n)} ${n === 1 ? singular : `${singular}s`}`;
}

function summarizeAppleSources(
  configs: SourceConfigMap,
  fresh: (src: SourceKind) => AdapterFreshness,
): readonly [SourceStatusSummary, SourceStatusSummary, SourceStatusSummary, SourceStatusSummary] {
  const mailN = countEnabled([configs.mail.workEnabled, configs.mail.personalEnabled]);
  const calN = countEnabled([
    configs.calendar.cals.work,
    configs.calendar.cals.personal,
    configs.calendar.cals.teams,
  ]);
  const noteN = countEnabled([
    configs.notes.folders.work,
    configs.notes.folders.meetings,
    configs.notes.folders.personal,
  ]);
  const remN = countEnabled([
    configs.reminders.lists.work,
    configs.reminders.lists.followups,
    configs.reminders.lists.personal,
  ]);
  return [
    {
      id: "mail",
      name: "Apple Mail",
      summary: `${plural(mailN, "account")} · ${configs.mail.silenceBanners ? "Quiet mode on" : "Alerts on"}`,
      configured: mailN > 0,
      freshness: fresh("mail"),
    },
    {
      id: "calendar",
      name: "Apple Calendar",
      summary: plural(calN, "calendar"),
      configured: configs.calendar.granted && calN > 0,
      freshness: fresh("calendar"),
    },
    {
      id: "notes",
      name: "Apple Notes",
      summary: noteN > 0 ? plural(noteN, "folder") : "Not configured",
      configured: noteN > 0,
      freshness: fresh("notes"),
    },
    {
      id: "reminders",
      name: "Apple Reminders",
      summary: configs.reminders.granted && remN > 0 ? plural(remN, "list") : "Not configured",
      configured: configs.reminders.granted && remN > 0,
      freshness: fresh("reminders"),
    },
  ];
}

function summarizeSources(
  configs: SourceConfigMap,
  accounts: ReadonlyArray<AccountSummary>,
  mode: "live" | "local-fixtures",
): Array<SourceStatusSummary> {
  const fresh = (src: SourceKind): AdapterFreshness =>
    accounts.find((a) => a.source === src)?.freshness ?? (mode === "live" ? "unavailable" : "live");
  const teamsAcc = accounts.find((a) => a.source === "teams");
  const slackAcc = accounts.find((a) => a.source === "slack");
  const teamsN = countEnabled(Object.values(configs.teams.channels));
  const slackN = countEnabled(Object.values(configs.slack.channels));
  const [mailSrc, calSrc, notesSrc, remSrc] = summarizeAppleSources(configs, fresh);
  const teamsSummary =
    mode === "live"
      ? (teamsAcc?.displayName ?? "Not detected")
      : `Tidewell · ${plural(teamsN, "channel")}`;
  let slackSummary = "Not configured";
  if (mode === "live") {
    slackSummary = slackAcc?.displayName ?? "Not detected";
  } else if (configs.slack.connected) {
    slackSummary = `Acme Studio · ${plural(slackN, "channel")}`;
  }
  return [
    mailSrc,
    {
      id: "teams",
      name: "Microsoft Teams",
      summary: teamsSummary,
      configured: mode === "live" ? teamsAcc !== undefined : teamsN > 0,
      freshness: fresh("teams"),
    },
    calSrc,
    notesSrc,
    remSrc,
    {
      id: "slack",
      name: "Slack",
      summary: slackSummary,
      configured: mode === "live" ? slackAcc !== undefined : configs.slack.connected,
      freshness: fresh("slack"),
    },
  ];
}

function collectRsvpById(
  calendarEvents: ReadonlyArray<WorkspaceSnapshot["calendarEvents"][number]>,
): Record<string, RsvpStatus> {
  const rsvpById: Record<string, RsvpStatus> = {};
  for (const ev of calendarEvents) {
    if (ev.inviteId !== undefined) {
      rsvpById[ev.inviteId] = ev.rsvpStatus;
    }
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

/** Reads complete workspace snapshot served by `airdustd` to `apps/web`. */
export function queryWorkspaceSnapshot(
  db: DatabaseSync,
  options: {
    readonly daemonVersion: string;
    readonly mode: "live" | "local-fixtures";
    readonly allowSend: boolean;
    readonly nowMs: number;
  },
): WorkspaceSnapshot {
  const accounts = queryAccounts(db);
  const sourceConfigs = querySourceConfigs(db);
  const enabledAccounts = accounts.filter((a) => a.enabled).map((a) => a.id);
  const useUtc = options.mode === "local-fixtures";
  const monthWindow = resolveSnapshotMonthWindow(options.nowMs, useUtc);
  const enabledTones: Array<"work" | "personal" | "teams"> = [
    ...(sourceConfigs.calendar.cals.work ? (["work"] as const) : []),
    ...(sourceConfigs.calendar.cals.personal ? (["personal"] as const) : []),
    ...(sourceConfigs.calendar.cals.teams ? (["teams"] as const) : []),
  ];
  const calendarEvents = queryCalendarEvents(db, {
    rangeStartMs: monthWindow.rangeStartMs,
    rangeEndMs: monthWindow.rangeEndMs,
    nowMs: options.nowMs,
    useUtc,
    enabledTones,
  });
  const { notes, reminders } = queryNotesAndReminders(db);
  const { contacts, outbox } = queryContactsAndOutbox(db);
  const totalIndexedItems =
    sqlGet<{ readonly c: number }>(db, `SELECT count(*) AS c FROM items`)?.c ?? 0;
  const nextEv = calendarEvents.find((ev) => !ev.past && ev.rsvpStatus !== "declined");
  return {
    daemonVersion: options.daemonVersion,
    mode: options.mode,
    allowSend: options.allowSend,
    totalIndexedItems,
    nowMs: options.nowMs,
    todayDayOfMonth: monthWindow.todayDayOfMonth,
    accounts,
    sources: summarizeSources(sourceConfigs, accounts, options.mode),
    sourceConfigs,
    inboxItems: queryInboxItems(db, { includeSettled: false, accountIds: enabledAccounts }),
    allInboxItems: queryInboxItems(db, { includeSettled: true, accountIds: enabledAccounts }),
    rsvpById: collectRsvpById(calendarEvents),
    channels: queryChatChannels(db),
    directMessages: queryDirectMessages(db),
    calendarEvents,
    agents: queryAgents(db),
    drafts: queryDrafts(db),
    notes,
    reminders,
    contacts,
    outbox,
    nextUpcomingEvent:
      nextEv !== undefined
        ? { title: nextEv.title, timeLabel: nextEv.timeRange.split("–")[0]?.trim() ?? "" }
        : undefined,
  };
}
