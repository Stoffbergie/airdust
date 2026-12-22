import type {
  AccountSummary,
  AdapterFreshness,
  SourceConfigMap,
  SourceKind,
  SourceStatusSummary,
  SystemPermissionsState,
} from "@airdust/contracts";

/** Context used to project real source status summaries for onboarding and Settings. */
export interface SourceSummaryContext {
  readonly configs: SourceConfigMap;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly mode: "live" | "local-fixtures";
  readonly permissions: SystemPermissionsState;
  readonly failingSources: ReadonlyArray<string>;
  readonly liveNoteFolders: number;
  readonly liveReminderLists: number;
}

function countEnabled(flags: ReadonlyArray<boolean>): number {
  return flags.filter(Boolean).length;
}

function plural(n: number, singular: string): string {
  return `${String(n)} ${n === 1 ? singular : `${singular}s`}`;
}

function freshnessFor(ctx: SourceSummaryContext, src: SourceKind): AdapterFreshness {
  return (
    ctx.accounts.find((a) => a.source === src)?.freshness ??
    (ctx.mode === "live" ? "unavailable" : "live")
  );
}

/** A chat account that synced before but has no open session now receives nothing until reconnected. */
function chatFreshnessFor(ctx: SourceSummaryContext, src: "teams" | "slack"): AdapterFreshness {
  const connectedBefore = ctx.accounts.filter(
    (a) => a.source === src && a.enabled && !a.id.endsWith(":detected"),
  );
  const needsReconnect = connectedBefore.some((a) => a.freshness !== "live");
  return ctx.mode === "live" && needsReconnect ? "reconnect_required" : freshnessFor(ctx, src);
}

function buildMailSourceSummary(
  ctx: SourceSummaryContext,
  fdaDenied: boolean,
): SourceStatusSummary {
  const mailN =
    ctx.mode === "live"
      ? ctx.accounts.filter((a) => a.source === "mail" && a.enabled).length
      : countEnabled([ctx.configs.mail.workEnabled, ctx.configs.mail.personalEnabled]);
  const quietLabel = ctx.configs.mail.silenceBanners ? "Quiet mode on" : "Alerts on";
  const mailSummary =
    ctx.mode === "live" ? plural(mailN, "account") : `${plural(mailN, "account")} · ${quietLabel}`;
  return {
    id: "mail",
    name: "Apple Mail",
    summary: fdaDenied ? "Full Disk Access required" : mailSummary,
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
  const calUnchecked = isLive && ctx.permissions.calendar === "unknown";
  const calGranted = isLive ? ctx.permissions.calendar === "granted" : ctx.configs.calendar.granted;
  let summary = "Calendar access required";
  if (calGranted) summary = plural(calN, "calendar");
  else if (calUnchecked) summary = "Not checked yet";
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
  let summary = "No notes found";
  if (fdaDenied) summary = "Full Disk Access required";
  else if (noteN > 0) summary = plural(noteN, "folder");
  return {
    id: "notes",
    name: "Apple Notes",
    summary,
    configured: !fdaDenied && noteN > 0,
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
  let summary = "No lists found";
  if (fdaDenied) summary = "Full Disk Access required";
  else if (remN > 0) summary = plural(remN, "list");
  return {
    id: "reminders",
    name: "Apple Reminders",
    summary,
    configured: !fdaDenied && remN > 0,
    freshness: fdaDenied ? "permission_required" : freshnessFor(ctx, "reminders"),
  };
}

function describeSourceProblem(
  ctx: SourceSummaryContext,
  source: SourceStatusSummary,
): string | undefined {
  if (ctx.mode !== "live") return undefined;
  if (source.id === "mail" && source.freshness === "permission_required") {
    return "Airdust cannot read Mail, Notes and Reminders while Full Disk Access is off.";
  }
  const hadCalendars = ctx.accounts.some((a) => a.source === "calendar");
  if (source.id === "calendar" && ctx.permissions.calendar === "denied" && hadCalendars) {
    return "Calendar access was turned off, so your calendar is no longer updating.";
  }
  if (source.freshness === "reconnect_required") {
    return `${source.name} is disconnected, so new messages are not arriving.`;
  }
  if (source.freshness !== "permission_required" && ctx.failingSources.includes(source.id)) {
    return `${source.name} has stopped updating. Airdust keeps trying.`;
  }
  return undefined;
}

function withProblem(ctx: SourceSummaryContext, source: SourceStatusSummary): SourceStatusSummary {
  const notice = describeSourceProblem(ctx, source);
  if (notice === undefined) return source;
  if (source.freshness === "permission_required" || source.freshness === "reconnect_required") {
    return { ...source, notice };
  }
  return { ...source, notice, summary: "Not updating", freshness: "degraded" };
}

/** Projects all 6 source status rows from live daemon accounts, notes, reminders, and permissions. */
export function summarizeWorkspaceSources(ctx: SourceSummaryContext): Array<SourceStatusSummary> {
  const fdaDenied = ctx.mode === "live" && ctx.permissions.fullDiskAccess === "denied";
  const teamsAccounts = ctx.accounts.filter((a) => a.source === "teams");
  const liveTeamsAccounts = teamsAccounts.filter((a) => a.freshness === "live");
  const slackAccounts = ctx.accounts.filter((a) => a.source === "slack");
  const liveSlackAccounts = slackAccounts.filter((a) => a.freshness === "live");
  const teamsN = countEnabled(Object.values(ctx.configs.teams.channels));
  const slackN = countEnabled(Object.values(ctx.configs.slack.channels));
  let teamsSummary = `Tidewell · ${plural(teamsN, "channel")}`;
  if (ctx.mode === "live") {
    teamsSummary =
      liveTeamsAccounts.length > 0
        ? `${plural(liveTeamsAccounts.length, "tenant")} connected`
        : (teamsAccounts[0]?.displayName ?? "Not detected");
  }
  let slackSummary = "Not configured";
  if (ctx.mode === "live") {
    slackSummary =
      liveSlackAccounts.length > 0
        ? `${plural(liveSlackAccounts.length, "workspace")} connected`
        : (slackAccounts[0]?.displayName ?? "Not detected");
  } else if (ctx.configs.slack.connected) {
    slackSummary = `Acme Studio · ${plural(slackN, "channel")}`;
  }

  const sources: Array<SourceStatusSummary> = [
    buildMailSourceSummary(ctx, fdaDenied),
    {
      id: "teams",
      name: "Microsoft Teams",
      summary: teamsSummary,
      configured: ctx.mode === "live" ? liveTeamsAccounts.length > 0 : teamsN > 0,
      freshness: chatFreshnessFor(ctx, "teams"),
    },
    buildCalendarSourceSummary(ctx),
    buildNotesSourceSummary(ctx, fdaDenied),
    buildRemindersSourceSummary(ctx, fdaDenied),
    {
      id: "slack",
      name: "Slack",
      summary: slackSummary,
      configured: ctx.mode === "live" ? liveSlackAccounts.length > 0 : ctx.configs.slack.connected,
      freshness: chatFreshnessFor(ctx, "slack"),
    },
  ];
  return sources.map((source) => withProblem(ctx, source));
}
