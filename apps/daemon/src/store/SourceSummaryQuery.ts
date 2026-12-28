import type { DatabaseSync } from "node:sqlite";

import type {
  AdapterFreshness,
  ConfiguredSourceId,
  SourceConfigMap,
  SourceKind,
  SourceStatusSummary,
} from "@airdust/contracts";

import { isNoteFolderIncluded, isReminderListIncluded } from "../adapters/noteReminderSettings.ts";
import { buildChatSourceSummary } from "./chatSourceSummary.ts";
import { countEnabledFolderParts } from "./FolderPartInventory.ts";
import { OWN_NOTES_ACCOUNT_ID } from "./OwnNotes.ts";
import { findSourceState, plural, type SourceSummaryContext } from "./sourceSummaryContext.ts";

/** Counts enabled Apple Notes folders and Reminders lists, including empty stored ones. */
export function summarizeFolderCounts(
  db: DatabaseSync,
  options: {
    readonly configs: SourceConfigMap;
    readonly isFixture: boolean;
    readonly notes: ReadonlyArray<{
      readonly isOwn?: boolean | undefined;
      readonly folderKey?: string | undefined;
      readonly folderName: string;
    }>;
    readonly reminders: ReadonlyArray<{
      readonly listKey?: string | undefined;
      readonly listName: string;
    }>;
  },
): { readonly noteFolderCount: number; readonly reminderListCount: number } {
  const { configs, isFixture, notes, reminders } = options;
  return {
    noteFolderCount:
      countEnabledFolderParts(db, "notes", (_src, name, key) =>
        isNoteFolderIncluded(name, configs.notes, isFixture, key),
      ) ?? new Set(notes.filter((n) => !n.isOwn).map((n) => n.folderKey ?? n.folderName)).size,
    reminderListCount:
      countEnabledFolderParts(db, "reminders", (_src, name, key) =>
        isReminderListIncluded(name, configs.reminders, isFixture, key),
      ) ?? new Set(reminders.map((r) => r.listKey ?? r.listName)).size,
  };
}

function freshnessFor(ctx: SourceSummaryContext, src: SourceKind): AdapterFreshness {
  return (
    ctx.accounts.find((a) => a.source === src)?.freshness ??
    (ctx.mode === "live" ? "unavailable" : "live")
  );
}

function buildMailSourceSummary(
  ctx: SourceSummaryContext,
  fdaDenied: boolean,
): SourceStatusSummary {
  const state = findSourceState(ctx, "mail");
  const names = ctx.accounts
    .filter((account) => account.source === "mail" && account.enabled)
    .map((account) => account.label || account.address);
  let summary = names.join(", ") || "No accounts";
  if (fdaDenied) summary = "Full Disk Access required";
  else if (state === "off") summary = "Off";
  return {
    id: "mail",
    name: "Apple Mail",
    summary,
    configured: !fdaDenied && names.length > 0,
    state,
    freshness: fdaDenied ? "permission_required" : freshnessFor(ctx, "mail"),
  };
}

function buildCalendarSourceSummary(ctx: SourceSummaryContext): SourceStatusSummary {
  const isLive = ctx.mode === "live";
  const state = findSourceState(ctx, "calendar");
  const teamsCount = !isLive && ctx.configs.calendar.cals.teams && state !== "off" ? 1 : 0;
  const count =
    ctx.accounts.filter((a) => a.source === "calendar" && a.enabled).length + teamsCount;
  const isUnchecked = isLive && ctx.permissions.calendar === "unknown";
  const isGranted = isLive ? ctx.permissions.calendar === "granted" : ctx.configs.calendar.granted;
  let summary = "Calendar access required";
  if (state === "off") summary = "Off";
  else if (isGranted) summary = plural(count, "calendar");
  else if (isUnchecked) {
    summary = ctx.calendarStatus === "not_asked" ? "Not allowed yet" : "Not checked yet";
  }
  return {
    id: "calendar",
    name: "Apple Calendar",
    summary,
    configured: isGranted && count > 0,
    state,
    freshness: isGranted ? freshnessFor(ctx, "calendar") : "permission_required",
  };
}

const FOLDER_SOURCES = {
  notes: { name: "Apple Notes", noun: "folder", none: "No notes found" },
  reminders: { name: "Apple Reminders", noun: "list", none: "No lists found" },
};

function buildFolderSourceSummary(
  ctx: SourceSummaryContext,
  source: { readonly id: "notes" | "reminders"; readonly count: number },
  fdaDenied: boolean,
): SourceStatusSummary {
  const { name, noun, none } = FOLDER_SOURCES[source.id];
  const state = findSourceState(ctx, source.id);
  let summary = source.count > 0 ? plural(source.count, noun) : none;
  if (fdaDenied) summary = "Full Disk Access required";
  else if (state === "off") summary = "Off";
  return {
    id: source.id,
    name,
    summary,
    configured: !fdaDenied && (state === "off" || source.count > 0),
    state,
    freshness: fdaDenied ? "permission_required" : freshnessFor(ctx, source.id),
  };
}

function describeLostAccess(
  ctx: SourceSummaryContext,
  sourceId: ConfiguredSourceId,
  hasEnabledAccount: boolean,
): string | undefined {
  const hasLocalItems =
    (findSourceState(ctx, "notes") !== "off" && ctx.noteFolderCount > 0) ||
    (findSourceState(ctx, "reminders") !== "off" && ctx.reminderListCount > 0);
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
  const hasEnabledAccount = ctx.accounts.some(
    (a) => a.source === source.id && a.id !== OWN_NOTES_ACCOUNT_ID && a.enabled,
  );
  if (source.freshness === "permission_required") {
    const notice = describeLostAccess(ctx, source.id, hasEnabledAccount) ?? source.notice;
    return { ...source, notice };
  }
  if (source.state === "off" || !ctx.failingSources.includes(source.id)) return source;
  const notice = `${source.name} has stopped updating. Airdust keeps trying.`;
  return { ...source, notice, summary: "Not updating", freshness: "degraded" };
}

/** Projects all source status rows from live daemon accounts, notes, reminders, and permissions. */
export function summarizeWorkspaceSources(ctx: SourceSummaryContext): Array<SourceStatusSummary> {
  const fdaDenied = ctx.mode === "live" && ctx.permissions.fullDiskAccess === "denied";
  const sources: Array<SourceStatusSummary> = [
    buildMailSourceSummary(ctx, fdaDenied),
    buildChatSourceSummary(ctx, "teams"),
    buildCalendarSourceSummary(ctx),
    buildFolderSourceSummary(ctx, { id: "notes", count: ctx.noteFolderCount }, fdaDenied),
    buildFolderSourceSummary(ctx, { id: "reminders", count: ctx.reminderListCount }, fdaDenied),
    buildChatSourceSummary(ctx, "slack"),
    ...(ctx.mode === "live" ? [buildChatSourceSummary(ctx, "whatsapp")] : []),
  ];
  return sources.map((source) => withProblem(ctx, source));
}
