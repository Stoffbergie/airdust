import type {
  AccountSummary,
  AdapterFreshness,
  SourceStatusSummary,
  ChatSourceId,
} from "@airdust/contracts";
import { isPlaceholderAccount } from "@airdust/shared/accounts/accountKey";
import { CHAT_SOURCE_NAMES } from "@airdust/shared/accounts/chatSources";

import {
  findSourceState,
  plural,
  type SourceSummaryContext,
} from "../../accounts/store/sourceSummaryContext.ts";

const NAMES = { ...CHAT_SOURCE_NAMES, teams: "Microsoft Teams" };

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

/** WhatsApp has one account and no sign-in of its own to ask for. */
function describeWhatsAppProblem(freshness: AdapterFreshness): string | undefined {
  switch (freshness) {
    case "permission_required":
      return "Airdust needs Full Disk Access to read WhatsApp.";
    case "reconnect_required":
      return "WhatsApp is signed out on this Mac. Open it and sign in, and Airdust picks it up.";
    case "degraded":
    case "stale":
      return "WhatsApp cannot be read right now. Airdust keeps trying.";
    case "live":
    case "unavailable":
      return undefined;
  }
}

function summarizeAccounts(
  source: ChatSourceId,
  accounts: ReadonlyArray<AccountSummary>,
  chatCount: number,
): string {
  if (accounts.some((account) => account.freshness === "unavailable")) {
    return "Getting conversations…";
  }
  if (source === "whatsapp") {
    const isDenied = accounts.some((account) => account.freshness === "permission_required");
    return isDenied ? "Full Disk Access required" : plural(chatCount, "chat");
  }
  const names = accounts.map((account) => account.label || account.displayName);
  return `${names.join(", ")}, ${plural(chatCount, "channel")}`;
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
    source,
    known.filter((account) => account.enabled),
    ctx.channelCounts[source],
  );
}

/** Projects the row of a chat app, with the reason when an account is no longer read. */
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
  const affectedNames = affected.map((account) => account.label).join(" and ");
  const notice =
    source === "whatsapp"
      ? describeWhatsAppProblem(freshness)
      : describeProblem(name, freshness, affectedNames);
  const state = findSourceState(ctx, source);
  const isKeychainLocked = freshness === "permission_required" && source !== "whatsapp";
  return {
    id: source,
    name,
    summary: describeSource(ctx, { source, state }, known),
    configured: known.length > 0,
    state,
    freshness: isKeychainLocked ? "reconnect_required" : freshness,
    ...(notice !== undefined ? { notice } : {}),
  };
}
