import type { AccountSummary, AdapterFreshness, SourceStatusSummary } from "@airdust/contracts";
import { isPlaceholderAccount } from "@airdust/shared/accountKey";

import { countEnabled, plural, type SourceSummaryContext } from "./sourceSummaryContext.ts";

interface ChatSourceWording {
  readonly source: "teams" | "slack";
  readonly name: string;
  readonly accountNoun: string;
}

const TEAMS: ChatSourceWording = {
  source: "teams",
  name: "Microsoft Teams",
  accountNoun: "tenant",
};
const SLACK: ChatSourceWording = { source: "slack", name: "Slack", accountNoun: "workspace" };

/** What needs the person most comes first. */
const FRESHNESS_BY_URGENCY: ReadonlyArray<AdapterFreshness> = [
  "permission_required",
  "reconnect_required",
  "degraded",
  "stale",
  "live",
];

function describeProblem(
  { name }: ChatSourceWording,
  freshness: AdapterFreshness,
  accountNames: string,
): string | undefined {
  switch (freshness) {
    case "permission_required":
      return `Airdust may not read the ${name} sign-in on this Mac. Connect ${name} again and allow access.`;
    case "reconnect_required":
      return `The ${name} sign-in for ${accountNames} has expired. Open ${name} and sign in, and Airdust picks it up.`;
    case "degraded":
      return `${name} refuses to show the conversations of ${accountNames}.`;
    case "stale":
      return `${name} cannot be read for ${accountNames} right now. Airdust keeps trying.`;
    case "live":
    case "unavailable":
      return undefined;
  }
}

function summarizeAccounts(
  { accountNoun }: ChatSourceWording,
  accounts: ReadonlyArray<AccountSummary>,
): string {
  if (accounts.some((account) => account.freshness === "unavailable")) {
    return "Getting conversations…";
  }
  const liveCount = accounts.filter((account) => account.freshness === "live").length;
  if (liveCount === accounts.length) return `${plural(liveCount, accountNoun)} connected`;
  return `${String(liveCount)} of ${plural(accounts.length, accountNoun)} connected`;
}

function summarizeUnusedSource(known: ReadonlyArray<AccountSummary>): string {
  if (known.length === 0) return "Not detected";
  return known.every((account) => isPlaceholderAccount(account.id))
    ? "Found on this Mac"
    : "Switched off";
}

function summarizeLiveChatSource(
  ctx: SourceSummaryContext,
  wording: ChatSourceWording,
): SourceStatusSummary {
  const known = ctx.accounts.filter((account) => account.source === wording.source);
  const accounts = known.filter((account) => account.enabled && !isPlaceholderAccount(account.id));
  const freshness =
    FRESHNESS_BY_URGENCY.find((level) => accounts.some((a) => a.freshness === level)) ??
    "unavailable";
  const affected = accounts.filter((account) => account.freshness === freshness);
  const notice = describeProblem(
    wording,
    freshness,
    affected.map((account) => account.label).join(" and "),
  );
  return {
    id: wording.source,
    name: wording.name,
    summary:
      accounts.length > 0 ? summarizeAccounts(wording, accounts) : summarizeUnusedSource(known),
    configured: known.some((account) => !isPlaceholderAccount(account.id)),
    freshness: freshness === "permission_required" ? "reconnect_required" : freshness,
    ...(notice !== undefined ? { notice } : {}),
  };
}

/** Projects the Microsoft Teams row, with the reason when a tenant is no longer read. */
export function buildTeamsSourceSummary(ctx: SourceSummaryContext): SourceStatusSummary {
  if (ctx.mode === "live") return summarizeLiveChatSource(ctx, TEAMS);
  const channelCount = countEnabled(Object.values(ctx.configs.teams.channels));
  return {
    id: "teams",
    name: TEAMS.name,
    summary: `Tidewell · ${plural(channelCount, "channel")}`,
    configured: channelCount > 0,
    freshness: "live",
  };
}

/** Projects the Slack row, with the reason when a workspace is no longer read. */
export function buildSlackSourceSummary(ctx: SourceSummaryContext): SourceStatusSummary {
  if (ctx.mode === "live") return summarizeLiveChatSource(ctx, SLACK);
  const channelCount = countEnabled(Object.values(ctx.configs.slack.channels));
  const { connected } = ctx.configs.slack;
  return {
    id: "slack",
    name: SLACK.name,
    summary: connected ? `Acme Studio · ${plural(channelCount, "channel")}` : "Not configured",
    configured: connected,
    freshness: "live",
  };
}
