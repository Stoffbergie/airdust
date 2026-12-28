import type {
  AccountSummary,
  AdapterFreshness,
  SourceStatusSummary,
  ChatSourceId,
} from "@airdust/contracts";
import { isPlaceholderAccount } from "@airdust/shared/accountKey";

import { findSourceState, plural, type SourceSummaryContext } from "./sourceSummaryContext.ts";

const NAMES = { teams: "Microsoft Teams", slack: "Slack" };

/** What needs the person most comes first. */
const FRESHNESS_BY_URGENCY: ReadonlyArray<AdapterFreshness> = [
  "permission_required",
  "reconnect_required",
  "degraded",
  "stale",
  "live",
];

function describeProblem(
  name: string,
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

function summarizeAccounts(accounts: ReadonlyArray<AccountSummary>, channelCount: number): string {
  if (accounts.some((account) => account.freshness === "unavailable")) {
    return "Getting conversations…";
  }
  const names = accounts.map((account) => account.label || account.displayName);
  return `${names.join(", ")}, ${plural(channelCount, "channel")}`;
}

function describeSource(
  ctx: SourceSummaryContext,
  { source, state }: { readonly source: ChatSourceId; readonly state: string },
  known: ReadonlyArray<AccountSummary>,
): string {
  if (state === "off") return "Off";
  if (state === "signed_out") {
    return source === "teams" || known.length > 0 ? "Signed out" : "";
  }
  return summarizeAccounts(
    known.filter((account) => account.enabled),
    ctx.channelCounts[source],
  );
}

/** Projects the row of Teams or Slack, with the reason when an account is no longer read. */
export function buildChatSourceSummary(
  ctx: SourceSummaryContext,
  source: ChatSourceId,
): SourceStatusSummary {
  const name = NAMES[source];
  const known = ctx.accounts.filter(
    (account) => account.source === source && !isPlaceholderAccount(account.id),
  );
  const accounts = known.filter((account) => account.enabled);
  const freshness =
    FRESHNESS_BY_URGENCY.find((level) => accounts.some((a) => a.freshness === level)) ??
    "unavailable";
  const affected = accounts.filter((account) => account.freshness === freshness);
  const notice = describeProblem(
    name,
    freshness,
    affected.map((account) => account.label).join(" and "),
  );
  const state = findSourceState(ctx, source);
  return {
    id: source,
    name,
    summary: describeSource(ctx, { source, state }, known),
    configured: known.length > 0,
    state,
    freshness: freshness === "permission_required" ? "reconnect_required" : freshness,
    ...(notice !== undefined ? { notice } : {}),
  };
}
