import type { ChatSourceId, FirstReadCount } from "@airdust/contracts";
import { isPlaceholderAccount } from "@airdust/shared/accounts/accountKey";
import { isChatSource } from "@airdust/shared/accounts/chatSources";

import type {
  AccountSummary,
  ChatChannel,
  ConfiguredSourceId,
  DirectMessageThread,
  InboxItem,
  NoteSummaryView,
  ReminderSummaryView,
  SourceStatusSummary,
} from "../../workspace/workspaceTypes.ts";
import { accountNeedsSignIn } from "../accounts/connect/chatSignInWords.ts";
import { describeFirstRead, measureEverything, measureShare } from "./firstRunShare.ts";
import {
  countForSource,
  type FirstRunFeedRow,
  formatReconnectLabel,
  toFeedRow,
} from "./firstRunSyncCounts.ts";

export {
  type FirstRunFeedRow,
  formatNeedsSignInSubtitle,
  formatProblemSubtitle,
} from "./firstRunSyncCounts.ts";

const OWN_NOTES_ACCOUNT_ID = "notes:airdust";

export interface FirstRunSyncRow {
  readonly id: ConfiguredSourceId;
  readonly title: string;
  readonly countLabel: string;
  readonly status: "syncing" | "done" | "needs_sign_in" | "problem" | "offline";
  /** How much of its first read is over, from 0 to 1. */
  readonly ratio: number;
  /** How full its ring is, when it says how many it has read of the ones it found. */
  readonly ringShare?: number | undefined;
  readonly notice?: string | undefined;
}

export interface FirstRunReconnectTarget {
  readonly key: string;
  readonly sourceId: ConfiguredSourceId;
  readonly accountId?: string | undefined;
  readonly title: string;
  readonly label: string;
}

export interface FirstRunSyncState {
  readonly rows: ReadonlyArray<FirstRunSyncRow>;
  readonly feed: ReadonlyArray<FirstRunFeedRow>;
  readonly needsSignIn: ReadonlyArray<FirstRunReconnectTarget>;
  readonly problems: ReadonlyArray<FirstRunSyncRow>;
  readonly isOfflineBlocked: boolean;
  readonly isReading: boolean;
  /** How much of everything is here, from 0 to 1. */
  readonly share: number;
  readonly isSettled: boolean;
}

export interface FirstRunSyncInput {
  readonly sources: ReadonlyArray<SourceStatusSummary>;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly inboxItems: ReadonlyArray<InboxItem>;
  readonly firstReads?: Readonly<Record<string, FirstReadCount>> | undefined;
  readonly syncedMailCount?: number | undefined;
  readonly syncedCalendarEventCount?: number | undefined;
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly directMessages: ReadonlyArray<DirectMessageThread>;
  readonly notes: ReadonlyArray<NoteSummaryView>;
  readonly reminders: ReadonlyArray<ReminderSummaryView>;
  readonly firstSyncPending: boolean;
  readonly calendarFirstSyncPending: boolean;
  readonly isOffline: boolean;
  readonly signingInSources?: Partial<Record<ChatSourceId, boolean>> | undefined;
  readonly skippedReconnectKeys?: ReadonlySet<string> | undefined;
}

const SOURCE_ORDER: ReadonlyArray<ConfiguredSourceId> = [
  "mail",
  "teams",
  "calendar",
  "notes",
  "reminders",
  "slack",
  "whatsapp",
];

const SOURCE_TITLES: Readonly<Record<ConfiguredSourceId, string>> = {
  mail: "Mail",
  teams: "Teams",
  calendar: "Calendar",
  notes: "Notes",
  reminders: "Reminders",
  slack: "Slack",
  whatsapp: "WhatsApp",
};

function activeAccountsFor(
  id: ConfiguredSourceId,
  accounts: ReadonlyArray<AccountSummary>,
): Array<AccountSummary> {
  return accounts.filter(
    (account) =>
      account.source === id &&
      account.enabled &&
      account.id !== OWN_NOTES_ACCOUNT_ID &&
      !isPlaceholderAccount(account.id),
  );
}

function collectReconnectTargets(
  id: ConfiguredSourceId,
  source: SourceStatusSummary | undefined,
  matching: ReadonlyArray<AccountSummary>,
  skipped: ReadonlySet<string>,
): Array<FirstRunReconnectTarget> {
  if (!isChatSource(id)) return [];
  const expiredAccounts = matching.filter(accountNeedsSignIn);
  if (expiredAccounts.length > 0) {
    return expiredAccounts
      .filter((account) => !skipped.has(account.id))
      .map((account) => ({
        key: account.id,
        sourceId: id,
        accountId: account.id,
        title: SOURCE_TITLES[id],
        label: formatReconnectLabel(SOURCE_TITLES[id], account, expiredAccounts),
      }));
  }
  const sourceKey = `source:${id}`;
  if (source?.freshness === "reconnect_required" && !skipped.has(sourceKey)) {
    return [{ key: sourceKey, sourceId: id, title: SOURCE_TITLES[id], label: SOURCE_TITLES[id] }];
  }
  return [];
}

function isFailingFreshness(freshness: AccountSummary["freshness"] | undefined): boolean {
  return freshness === "degraded" || freshness === "stale" || freshness === "permission_required";
}

function isSourceProblem(
  id: ConfiguredSourceId,
  matching: ReadonlyArray<AccountSummary>,
  source: SourceStatusSummary | undefined,
): boolean {
  const isChatReconnect = isChatSource(id) && source?.freshness === "reconnect_required";
  if (isFailingFreshness(source?.freshness) || (!isChatReconnect && source?.notice !== undefined)) {
    return true;
  }
  return matching.some((account) => isFailingFreshness(account.freshness));
}

function isSigningInSource(
  id: ConfiguredSourceId,
  signingInSources: FirstRunSyncInput["signingInSources"],
): boolean {
  return isChatSource(id) && signingInSources?.[id] === true;
}

function shouldIncludeSource(args: {
  readonly id: ConfiguredSourceId;
  readonly source: SourceStatusSummary | undefined;
  readonly matching: ReadonlyArray<AccountSummary>;
  readonly calendarPending: boolean;
  readonly isSigningIn: boolean;
}): boolean {
  const { id, source, matching, calendarPending, isSigningIn } = args;
  if (isSigningIn) return true;
  if (source?.state === "off") return false;
  if (matching.length > 0) return true;
  if (source?.state !== "on") return false;
  if (source.configured || isSourceProblem(id, matching, source)) return true;
  return id === "calendar" && calendarPending;
}

function buildSyncingRow(
  id: ConfiguredSourceId,
  read: {
    readonly label: string;
    readonly share: number;
    readonly ringShare?: number | undefined;
  },
  isOffline: boolean,
): FirstRunSyncRow {
  if (isOffline && isChatSource(id) && id !== "whatsapp") {
    return {
      id,
      title: SOURCE_TITLES[id],
      countLabel: "Waiting for internet",
      status: "offline",
      ratio: 1,
    };
  }
  return {
    id,
    title: SOURCE_TITLES[id],
    countLabel: read.label,
    status: "syncing",
    ratio: read.share,
    ringShare: read.ringShare,
  };
}

function buildProblemRow(
  id: ConfiguredSourceId,
  source: SourceStatusSummary | undefined,
): FirstRunSyncRow {
  const isSkippedChat = isChatSource(id) && source?.freshness === "reconnect_required";
  return {
    id,
    title: SOURCE_TITLES[id],
    countLabel: isSkippedChat ? "Not updating" : source?.summary || "Not updating",
    status: "problem",
    notice: isSkippedChat ? undefined : source?.notice,
    ratio: 1,
  };
}

function isPendingInitialRead(id: ConfiguredSourceId, args: FirstRunSyncInput): boolean {
  if (id === "calendar") return args.calendarFirstSyncPending;
  return !isChatSource(id) && args.firstSyncPending;
}

/**
 * How far a source counts while its account is signed out or signing in, so that no progress is
 * lost.
 */
const UNREAD_RATIO = 0.35;

function buildSourceRow(
  args: FirstRunSyncInput & {
    readonly id: ConfiguredSourceId;
    readonly source: SourceStatusSummary | undefined;
    readonly matching: ReadonlyArray<AccountSummary>;
    readonly activeReconnects: ReadonlyArray<FirstRunReconnectTarget>;
    readonly isSigningIn: boolean;
  },
): FirstRunSyncRow {
  const { id, source, matching, activeReconnects, isSigningIn } = args;
  const title = SOURCE_TITLES[id];
  if (isSigningIn)
    return { id, title, countLabel: "Signing in…", status: "syncing", ratio: UNREAD_RATIO };
  if (activeReconnects.length > 0) {
    return { id, title, countLabel: "Signed out", status: "needs_sign_in", ratio: UNREAD_RATIO };
  }
  const healthyAccounts = matching.filter((account) => !accountNeedsSignIn(account));
  const isReading =
    isPendingInitialRead(id, args) ||
    healthyAccounts.some((account) => account.messagesSoFar !== undefined) ||
    healthyAccounts.some((account) => account.freshness === "unavailable");
  if (isReading) {
    const measured = countForSource({ ...args, matching: healthyAccounts });
    const { firstReads = {} } = args;
    const counted = describeFirstRead(id, firstReads, healthyAccounts);
    const share = measureShare(id, {
      firstReads,
      matching: healthyAccounts,
      count: measured.count,
    });
    return buildSyncingRow(id, { label: measured.label, share, ...counted }, args.isOffline);
  }
  if (isSourceProblem(id, healthyAccounts, source)) return buildProblemRow(id, source);
  const measured = countForSource({ ...args, matching: healthyAccounts });
  return { id, title, countLabel: measured.label, status: "done", ratio: 1 };
}

/** Projects real per-app sync status, arriving inbox feed, and reconnect needs for first run. */
export function buildFirstRunSyncState(args: FirstRunSyncInput): FirstRunSyncState {
  const byId = new Map(args.sources.map((source) => [source.id, source]));
  const skipped = args.skippedReconnectKeys ?? new Set<string>();
  const rows: Array<FirstRunSyncRow> = [];
  const needsSignIn: Array<FirstRunReconnectTarget> = [];
  for (const id of SOURCE_ORDER) {
    const source = byId.get(id);
    const matching = activeAccountsFor(id, args.accounts);
    const isSigningIn = isSigningInSource(id, args.signingInSources);
    if (
      !shouldIncludeSource({
        id,
        source,
        matching,
        calendarPending: args.calendarFirstSyncPending,
        isSigningIn,
      })
    ) {
      continue;
    }
    const activeReconnects = isSigningIn
      ? []
      : collectReconnectTargets(id, source, matching, skipped);
    needsSignIn.push(...activeReconnects);
    rows.push(buildSourceRow({ ...args, id, source, matching, activeReconnects, isSigningIn }));
  }
  const feed = args.inboxItems.slice(0, 8).map(toFeedRow);
  const problems = rows.filter((row) => row.status === "problem");
  const isOfflineBlocked = rows.some((row) => row.status === "offline");
  const isReading =
    args.firstSyncPending ||
    args.calendarFirstSyncPending ||
    rows.some((row) => row.status === "syncing");
  const isSettled =
    !isReading && needsSignIn.length === 0 && problems.length === 0 && !isOfflineBlocked;
  const share = measureEverything(rows);
  return { rows, feed, needsSignIn, problems, isOfflineBlocked, isReading, share, isSettled };
}
