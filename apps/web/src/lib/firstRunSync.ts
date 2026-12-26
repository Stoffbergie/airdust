import { isPlaceholderAccount } from "@airdust/shared/accountKey";

import type {
  AccountSummary,
  AvatarTint,
  ChatChannel,
  ConfiguredSourceId,
  DirectMessageThread,
  InboxItem,
  InboxItemKind,
  NoteSummaryView,
  ReminderSummaryView,
  SourceStatusSummary,
} from "./workspaceTypes.ts";

export interface FirstRunSyncRow {
  readonly id: ConfiguredSourceId;
  readonly title: string;
  readonly countLabel: string;
  readonly status: "syncing" | "done" | "needs_sign_in";
  readonly ratio: number;
}

export interface FirstRunFeedRow {
  readonly id: string;
  readonly kind: InboxItemKind;
  readonly source: InboxItem["source"];
  readonly title: string;
  readonly subtitle: string;
  readonly time: string;
  readonly initials?: string | undefined;
  readonly tint?: AvatarTint | undefined;
  readonly avatarUrl?: string | undefined;
  readonly senderEmail?: string | undefined;
  readonly calendarDay?: string | undefined;
}

export interface FirstRunSyncState {
  readonly rows: ReadonlyArray<FirstRunSyncRow>;
  readonly feed: ReadonlyArray<FirstRunFeedRow>;
  readonly needsSignIn: ReadonlyArray<FirstRunSyncRow>;
  readonly progress: number;
  readonly isSettled: boolean;
}

const SOURCE_ORDER: ReadonlyArray<ConfiguredSourceId> = [
  "mail",
  "teams",
  "calendar",
  "notes",
  "reminders",
  "slack",
];

const SOURCE_TITLES: Readonly<Record<ConfiguredSourceId, string>> = {
  mail: "Mail",
  teams: "Teams",
  calendar: "Calendar",
  notes: "Notes",
  reminders: "Reminders",
  slack: "Slack",
};

function pluralCount(count: number, singular: string, plural: string): string {
  const formatted = count.toLocaleString("en-US");
  return `${formatted} ${count === 1 ? singular : plural}`;
}

function countForSource(args: {
  readonly id: ConfiguredSourceId;
  readonly source: SourceStatusSummary | undefined;
  readonly inboxItems: ReadonlyArray<InboxItem>;
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly directMessages: ReadonlyArray<DirectMessageThread>;
  readonly notes: ReadonlyArray<NoteSummaryView>;
  readonly reminders: ReadonlyArray<ReminderSummaryView>;
}): { readonly label: string; readonly count: number } {
  const { id, source, inboxItems, channels, directMessages, notes, reminders } = args;
  if (id === "mail") {
    const count = inboxItems.filter((item) => item.source === "mail").length;
    return {
      label: count > 0 ? pluralCount(count, "mail", "mails") : (source?.summary ?? "Ready"),
      count,
    };
  }
  if (id === "teams" || id === "slack") {
    const count =
      channels.filter((ch) => ch.source === id).length +
      directMessages.filter((dm) => dm.source === id).length;
    return {
      label: count > 0 ? pluralCount(count, "chat", "chats") : (source?.summary ?? "Ready"),
      count,
    };
  }
  if (id === "calendar") {
    const count = inboxItems.filter((item) => item.kind === "calendar").length;
    return {
      label: count > 0 ? pluralCount(count, "event", "events") : (source?.summary ?? "Ready"),
      count,
    };
  }
  if (id === "notes")
    return { label: pluralCount(notes.length, "note", "notes"), count: notes.length };
  return {
    label: pluralCount(reminders.length, "reminder", "reminders"),
    count: reminders.length,
  };
}

function activeAccountsFor(
  id: ConfiguredSourceId,
  accounts: ReadonlyArray<AccountSummary>,
): Array<AccountSummary> {
  return accounts.filter(
    (account) => account.source === id && account.enabled && !isPlaceholderAccount(account.id),
  );
}

function isSourceSignedOut(
  matching: ReadonlyArray<AccountSummary>,
  source: SourceStatusSummary | undefined,
): boolean {
  return (
    matching.some((account) => account.freshness === "reconnect_required") ||
    source?.freshness === "reconnect_required"
  );
}

function readMessagesSoFar(matching: ReadonlyArray<AccountSummary>): number | undefined {
  let total = 0;
  let hasAny = false;
  for (const account of matching) {
    if (account.messagesSoFar === undefined) continue;
    hasAny = true;
    total += account.messagesSoFar;
  }
  return hasAny ? total : undefined;
}

function buildSourceRow(args: {
  readonly id: ConfiguredSourceId;
  readonly source: SourceStatusSummary | undefined;
  readonly matching: ReadonlyArray<AccountSummary>;
  readonly inboxItems: ReadonlyArray<InboxItem>;
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly directMessages: ReadonlyArray<DirectMessageThread>;
  readonly notes: ReadonlyArray<NoteSummaryView>;
  readonly reminders: ReadonlyArray<ReminderSummaryView>;
  readonly firstSyncPending: boolean;
}): FirstRunSyncRow {
  const { id, source, matching, firstSyncPending } = args;
  if (isSourceSignedOut(matching, source)) {
    return {
      id,
      title: SOURCE_TITLES[id],
      countLabel: "Signed out",
      status: "needs_sign_in",
      ratio: 1,
    };
  }
  const readingSoFar = readMessagesSoFar(matching);
  const isReading =
    firstSyncPending ||
    readingSoFar !== undefined ||
    matching.some((account) => account.freshness === "unavailable");
  const measured = countForSource(args);
  if (!isReading) {
    return { id, title: SOURCE_TITLES[id], countLabel: measured.label, status: "done", ratio: 1 };
  }
  const countLabel =
    readingSoFar !== undefined && readingSoFar > 0
      ? `${pluralCount(readingSoFar, "message", "messages")} so far`
      : measured.label;
  const hasProgress = (readingSoFar ?? 0) > 0 || measured.count > 0;
  return {
    id,
    title: SOURCE_TITLES[id],
    countLabel,
    status: "syncing",
    ratio: hasProgress ? 0.55 : 0.2,
  };
}

/** Projects real per-app sync status, arriving inbox feed, and reconnect needs for first run. */
export function buildFirstRunSyncState(args: {
  readonly sources: ReadonlyArray<SourceStatusSummary>;
  readonly accounts: ReadonlyArray<AccountSummary>;
  readonly inboxItems: ReadonlyArray<InboxItem>;
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly directMessages: ReadonlyArray<DirectMessageThread>;
  readonly notes: ReadonlyArray<NoteSummaryView>;
  readonly reminders: ReadonlyArray<ReminderSummaryView>;
  readonly firstSyncPending: boolean;
}): FirstRunSyncState {
  const byId = new Map(args.sources.map((source) => [source.id, source]));
  const rows: Array<FirstRunSyncRow> = [];
  for (const id of SOURCE_ORDER) {
    const source = byId.get(id);
    const matching = activeAccountsFor(id, args.accounts);
    if (matching.length === 0 && !(source?.state === "on" && source.configured)) continue;
    rows.push(buildSourceRow({ ...args, id, source, matching }));
  }
  const feed: Array<FirstRunFeedRow> = args.inboxItems.slice(0, 8).map((item) => ({
    id: item.id,
    kind: item.kind,
    source: item.source,
    title: item.sender || item.title,
    subtitle: item.title || item.snippet,
    time: item.time,
    initials: item.initials,
    tint: item.tint,
    avatarUrl: item.avatarUrl,
    senderEmail: item.senderEmail,
    calendarDay: item.calendarDay,
  }));
  const needsSignIn = rows.filter((row) => row.status === "needs_sign_in");
  const isReading = args.firstSyncPending || rows.some((row) => row.status === "syncing");
  const isSettled = !isReading && needsSignIn.length === 0;
  const sum = rows.reduce((total, row) => total + row.ratio, 0);
  const fallback = isSettled ? 100 : 50;
  const rawProgress = rows.length === 0 ? fallback : Math.round((sum / rows.length) * 100);
  const progress = isSettled ? 100 : Math.min(96, Math.max(12, rawProgress));
  return { rows, feed, needsSignIn, progress, isSettled };
}

/** Formats the subtitle for the Nearly there screen when one or more sources need sign-in. */
export function formatNeedsSignInSubtitle(rows: ReadonlyArray<FirstRunSyncRow>): string {
  const names = rows.map((row) => row.title);
  if (names.length === 1) {
    return `${names[0] ?? "An account"} needs you to sign in again. Everything else is ready.`;
  }
  const joined = `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;
  return `${joined} need you to sign in again. Everything else is ready.`;
}
