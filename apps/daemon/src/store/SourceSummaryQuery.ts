import type {
  AdapterFreshness,
  ConfiguredSourceId,
  SourceKind,
  SourceStatusSummary,
} from "@airdust/contracts";

import { buildSlackSourceSummary, buildTeamsSourceSummary } from "./chatSourceSummary.ts";
import { countEnabled, plural, type SourceSummaryContext } from "./sourceSummaryContext.ts";

function freshnessFor(ctx: SourceSummaryContext, src: SourceKind): AdapterFreshness {
  return (
    ctx.accounts.find((a) => a.source === src)?.freshness ??
    (ctx.mode === "live" ? "unavailable" : "live")
  );
}

function isSwitchedOff(ctx: SourceSummaryContext, source: SourceKind): boolean {
  const accounts = ctx.accounts.filter((account) => account.source === source);
  return accounts.length > 0 && accounts.every((account) => !account.enabled);
}

function buildMailSourceSummary(
  ctx: SourceSummaryContext,
  fdaDenied: boolean,
): SourceStatusSummary {
  const mailN =
    ctx.mode === "live"
      ? ctx.accounts.filter((a) => a.source === "mail" && a.enabled).length
      : countEnabled([ctx.configs.mail.workEnabled, ctx.configs.mail.personalEnabled]);
  return {
    id: "mail",
    name: "Apple Mail",
    summary: fdaDenied ? "Full Disk Access required" : plural(mailN, "account"),
    configured: !fdaDenied && mailN > 0,
    freshness: fdaDenied ? "permission_required" : freshnessFor(ctx, "mail"),
  };
}

function buildCalendarSourceSummary(ctx: SourceSummaryContext): SourceStatusSummary {
  const isLive = ctx.mode === "live";
  const calN = isLive
    ? ctx.accounts.filter((a) => a.source === "calendar" && a.enabled).length
    : countEnabled([
        ctx.configs.calendar.cals.work,
        ctx.configs.calendar.cals.personal,
        ctx.configs.calendar.cals.teams,
      ]);
  const calUnchecked = isLive && ctx.permissions.calendar === "unknown" && calN === 0;
  const calGranted = isLive ? ctx.permissions.calendar === "granted" : ctx.configs.calendar.granted;
  let summary = "Calendar access required";
  if (calGranted) summary = plural(calN, "calendar");
  else if (calUnchecked) {
    summary = ctx.calendarStatus === "not_asked" ? "Not allowed yet" : "Not checked yet";
  }
  return {
    id: "calendar",
    name: "Apple Calendar",
    summary,
    configured: calGranted && calN > 0,
    freshness: calGranted ? freshnessFor(ctx, "calendar") : "permission_required",
  };
}

function buildNotesSourceSummary(
  ctx: SourceSummaryContext,
  fdaDenied: boolean,
): SourceStatusSummary {
  const noteN =
    ctx.mode === "live"
      ? ctx.liveNoteFolders
      : countEnabled([
          ctx.configs.notes.folders.work,
          ctx.configs.notes.folders.meetings,
          ctx.configs.notes.folders.personal,
        ]);
  const isOff = isSwitchedOff(ctx, "notes");
  let summary = "No notes found";
  if (fdaDenied) summary = "Full Disk Access required";
  else if (isOff) summary = "Switched off";
  else if (noteN > 0) summary = plural(noteN, "folder");
  return {
    id: "notes",
    name: "Apple Notes",
    summary,
    configured: !fdaDenied && (isOff || noteN > 0),
    freshness: fdaDenied ? "permission_required" : freshnessFor(ctx, "notes"),
  };
}

function buildRemindersSourceSummary(
  ctx: SourceSummaryContext,
  fdaDenied: boolean,
): SourceStatusSummary {
  const remN =
    ctx.mode === "live"
      ? ctx.liveReminderLists
      : countEnabled([
          ctx.configs.reminders.lists.work,
          ctx.configs.reminders.lists.followups,
          ctx.configs.reminders.lists.personal,
        ]);
  const isOff = isSwitchedOff(ctx, "reminders");
  let summary = "No lists found";
  if (fdaDenied) summary = "Full Disk Access required";
  else if (isOff) summary = "Switched off";
  else if (remN > 0) summary = plural(remN, "list");
  return {
    id: "reminders",
    name: "Apple Reminders",
    summary,
    configured: !fdaDenied && (isOff || remN > 0),
    freshness: fdaDenied ? "permission_required" : freshnessFor(ctx, "reminders"),
  };
}

function describeLostAccess(
  ctx: SourceSummaryContext,
  sourceId: ConfiguredSourceId,
  hasEnabledAccount: boolean,
): string | undefined {
  const hasLocalItems = ctx.liveNoteFolders > 0 || ctx.liveReminderLists > 0;
  if (sourceId === "mail" && (hasEnabledAccount || hasLocalItems)) {
    return "Airdust cannot read Mail, Notes and Reminders while Full Disk Access is off.";
  }
  if (sourceId === "calendar" && hasEnabledAccount) {
    return "Airdust has no access to Calendar, so your calendar is no longer updating.";
  }
  return undefined;
}

function withProblem(ctx: SourceSummaryContext, source: SourceStatusSummary): SourceStatusSummary {
  if (ctx.mode !== "live") return source;
  const hasEnabledAccount = ctx.accounts.some((a) => a.source === source.id && a.enabled);
  if (source.freshness === "permission_required") {
    return { ...source, notice: describeLostAccess(ctx, source.id, hasEnabledAccount) };
  }
  if (isSwitchedOff(ctx, source.id) || !ctx.failingSources.includes(source.id)) return source;
  const notice = `${source.name} has stopped updating. Airdust keeps trying.`;
  return { ...source, notice, summary: "Not updating", freshness: "degraded" };
}

/** Projects all 6 source status rows from live daemon accounts, notes, reminders, and permissions. */
export function summarizeWorkspaceSources(ctx: SourceSummaryContext): Array<SourceStatusSummary> {
  const fdaDenied = ctx.mode === "live" && ctx.permissions.fullDiskAccess === "denied";
  const sources: Array<SourceStatusSummary> = [
    buildMailSourceSummary(ctx, fdaDenied),
    buildTeamsSourceSummary(ctx),
    buildCalendarSourceSummary(ctx),
    buildNotesSourceSummary(ctx, fdaDenied),
    buildRemindersSourceSummary(ctx, fdaDenied),
    buildSlackSourceSummary(ctx),
  ];
  return sources.map((source) => withProblem(ctx, source));
}
