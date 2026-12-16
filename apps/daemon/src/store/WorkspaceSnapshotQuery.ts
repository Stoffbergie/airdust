// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import type {
  AccountSummary,
  AdapterFreshness,
  AvatarTint,
  ContactSuggestionView,
  NoteSummaryView,
  OutboxEntryView,
  ReminderSummaryView,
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
import { DAY_MS, parseJsonSafe, sqlAll, sqlGet } from "./queryRows.ts";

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

function queryNotesAndReminders(db: DatabaseSync): {
  readonly notes: Array<NoteSummaryView>;
  readonly reminders: Array<ReminderSummaryView>;
} {
  const noteRows = sqlAll<{
    readonly id: string;
    readonly folder_name: string;
    readonly title: string;
    readonly snippet: string;
    readonly updated_time: string;
    readonly locked: number;
    readonly checklist_done: number;
    readonly checklist_total: number;
  }>(
    db,
    `SELECT id, folder_name, title, snippet, updated_time, locked, checklist_done, checklist_total
     FROM notes_index ORDER BY updated_at DESC`,
  );
  const remRows = sqlAll<{
    readonly id: string;
    readonly list_name: string;
    readonly title: string;
    readonly due_label: string | null;
    readonly flagged: number;
    readonly completed: number;
    readonly tags_json: string;
    readonly section_name: string | null;
  }>(
    db,
    `SELECT id, list_name, title, due_label, flagged, completed, tags_json, section_name
     FROM reminders_index ORDER BY completed ASC, id ASC`,
  );
  return {
    notes: noteRows.map((n) => ({
      id: n.id,
      folderName: n.folder_name,
      title: n.title,
      snippet: n.snippet,
      updatedTime: n.updated_time,
      locked: n.locked === 1,
      checklistDone: n.checklist_done,
      checklistTotal: n.checklist_total,
    })),
    reminders: remRows.map((r) => ({
      id: r.id,
      listName: r.list_name,
      title: r.title,
      dueLabel: r.due_label ?? undefined,
      flagged: r.flagged === 1,
      completed: r.completed === 1,
      tags: parseJsonSafe<Array<string>>(r.tags_json, []),
      sectionName: r.section_name ?? undefined,
    })),
  };
}

function queryContactsAndOutbox(db: DatabaseSync): {
  readonly contacts: Array<ContactSuggestionView>;
  readonly outbox: Array<OutboxEntryView>;
} {
  const contactRows = sqlAll<{
    readonly subject_id: string;
    readonly display_name: string;
    readonly value_norm: string;
    readonly initials: string;
    readonly tint: string;
    readonly avatar_url: string | null;
    readonly source: string;
  }>(
    db,
    `SELECT subject_id, display_name, value_norm, initials, tint, avatar_url, source
     FROM identity_endpoints
     WHERE is_self = 0 AND value_norm LIKE '%@%'
     GROUP BY value_norm
     ORDER BY display_name ASC`,
  );
  const outboxRows = sqlAll<{
    readonly id: string;
    readonly kind: string;
    readonly account_address: string;
    readonly summary: string;
    readonly state: string;
    readonly created_at: number;
  }>(
    db,
    `SELECT id, kind, account_address, summary, state, created_at FROM outbox ORDER BY created_at DESC LIMIT 20`,
  );
  return {
    contacts: contactRows.map((c) => ({
      id: c.subject_id,
      name: c.display_name,
      email: c.value_norm,
      initials: c.initials,
      tint: c.tint as AvatarTint,
      avatarUrl: c.avatar_url ?? undefined,
      sourceLabel: c.source,
    })),
    outbox: outboxRows.map((o) => ({
      id: o.id,
      kind: o.kind,
      accountAddress: o.account_address,
      summary: o.summary,
      state: o.state as OutboxEntryView["state"],
      createdAt: o.created_at,
    })),
  };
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
  const dayStart = options.nowMs - (options.nowMs % DAY_MS);
  const enabledTones: Array<"work" | "personal" | "teams"> = [
    ...(sourceConfigs.calendar.cals.work ? (["work"] as const) : []),
    ...(sourceConfigs.calendar.cals.personal ? (["personal"] as const) : []),
    ...(sourceConfigs.calendar.cals.teams ? (["teams"] as const) : []),
  ];
  const calendarEvents = queryCalendarEvents(db, {
    rangeStartMs: dayStart - 3 * DAY_MS,
    rangeEndMs: dayStart + 14 * DAY_MS,
    nowMs: options.nowMs,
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
    todayDayOfMonth: new Date(options.nowMs).getUTCDate(),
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
