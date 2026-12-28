import { formatMonthLabel } from "./inboxItems.ts";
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
  readonly calendarMonth?: string | undefined;
}

export interface SourceCountArgs {
  readonly id: ConfiguredSourceId;
  readonly source: SourceStatusSummary | undefined;
  readonly matching: ReadonlyArray<AccountSummary>;
  readonly inboxItems: ReadonlyArray<InboxItem>;
  readonly syncedMailCount?: number | undefined;
  readonly syncedCalendarEventCount?: number | undefined;
  readonly channels: ReadonlyArray<ChatChannel>;
  readonly directMessages: ReadonlyArray<DirectMessageThread>;
  readonly notes: ReadonlyArray<NoteSummaryView>;
  readonly reminders: ReadonlyArray<ReminderSummaryView>;
}

/** Formats a count with singular/plural noun and thousands separator. */
export function pluralCount(count: number, singular: string, plural: string): string {
  const formatted = count.toLocaleString("en-US");
  return `${formatted} ${count === 1 ? singular : plural}`;
}

function countMail(args: SourceCountArgs): { readonly label: string; readonly count: number } {
  const inboxTotal = args.inboxItems.filter(
    (item) => item.source === "mail" && item.kind === "mail",
  ).length;
  const count = Math.max(args.syncedMailCount ?? 0, inboxTotal);
  return {
    label: count > 0 ? pluralCount(count, "email", "emails") : (args.source?.summary ?? "Ready"),
    count,
  };
}

function countChat(args: SourceCountArgs): { readonly label: string; readonly count: number } {
  const activeIds = new Set<string>(args.matching.map((account) => account.id));
  if (activeIds.size === 0) return { label: "Skipped", count: 0 };
  const count =
    args.channels.filter(
      (ch) => ch.source === args.id && !ch.isRepeated && activeIds.has(ch.accountId),
    ).length +
    args.directMessages.filter(
      (dm) => dm.source === args.id && !dm.isRepeated && activeIds.has(dm.accountId),
    ).length;
  return {
    label: count > 0 ? pluralCount(count, "chat", "chats") : (args.source?.summary ?? "Ready"),
    count,
  };
}

function countCalendar(args: SourceCountArgs): { readonly label: string; readonly count: number } {
  const inviteCount = args.inboxItems.filter((item) => item.kind === "calendar").length;
  const count = Math.max(args.syncedCalendarEventCount ?? 0, inviteCount);
  return {
    label: count > 0 ? pluralCount(count, "event", "events") : (args.source?.summary ?? "Ready"),
    count,
  };
}

function countNotes(args: SourceCountArgs): { readonly label: string; readonly count: number } {
  const count = args.notes.filter((note) => !note.isOwn).length;
  return {
    label: count > 0 ? pluralCount(count, "note", "notes") : (args.source?.summary ?? "0 notes"),
    count,
  };
}

function countReminders(args: SourceCountArgs): { readonly label: string; readonly count: number } {
  return {
    label: pluralCount(args.reminders.length, "reminder", "reminders"),
    count: args.reminders.length,
  };
}

const COUNTERS: Readonly<
  Record<
    ConfiguredSourceId,
    (args: SourceCountArgs) => { readonly label: string; readonly count: number }
  >
> = {
  mail: countMail,
  teams: countChat,
  calendar: countCalendar,
  notes: countNotes,
  reminders: countReminders,
  slack: countChat,
  whatsapp: countChat,
};

/** Returns the real synced count and display label for one source on the first-run sync screen. */
export function countForSource(args: SourceCountArgs): {
  readonly label: string;
  readonly count: number;
} {
  return COUNTERS[args.id](args);
}

/** Projects one inbox item into a feed row on the first-run sync screen. */
export function toFeedRow(item: InboxItem): FirstRunFeedRow {
  return {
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
    calendarDay: item.calendarDayNum !== undefined ? String(item.calendarDayNum) : item.calendarDay,
    calendarMonth: formatMonthLabel(item.eventStartAt),
  };
}

function canonicalAccountName(sourceTitle: string, account: AccountSummary): string {
  const raw = (account.label || account.displayName).trim();
  return raw.toLowerCase() === sourceTitle.toLowerCase() ? "" : raw;
}

function pickUniqueDetail(
  account: AccountSummary,
  name: string,
  collidingPeers: ReadonlyArray<AccountSummary>,
): string | undefined {
  if (collidingPeers.length === 0) return undefined;
  const address = account.address.trim();
  const detail = address !== "" && address !== name ? address : undefined;
  if (detail === undefined) return account.id;
  const isDetailShared = collidingPeers.some(
    (other) => other.address.trim().toLowerCase() === detail.toLowerCase(),
  );
  return isDetailShared ? account.id : detail;
}

/** Disambiguates colliding expired workspace names with a unique address or account id. */
export function formatReconnectLabel(
  sourceTitle: string,
  account: AccountSummary,
  peers: ReadonlyArray<AccountSummary>,
): string {
  const name = canonicalAccountName(sourceTitle, account);
  const collidingPeers = peers.filter(
    (other) => other.id !== account.id && canonicalAccountName(sourceTitle, other) === name,
  );
  const uniqueDetail = pickUniqueDetail(account, name, collidingPeers);
  if (name === "") {
    return uniqueDetail !== undefined ? `${sourceTitle} (${uniqueDetail})` : sourceTitle;
  }
  const shown = uniqueDetail !== undefined ? `${name} · ${uniqueDetail}` : name;
  return `${sourceTitle} (${shown})`;
}

/** Computes bounded sync progress percentage across active source rows. */
export function computeSyncProgress(
  rows: ReadonlyArray<{ readonly ratio: number }>,
  isSettled: boolean,
): number {
  if (isSettled) return 100;
  if (rows.length === 0) return 50;
  const sum = rows.reduce((total, row) => total + row.ratio, 0);
  return Math.min(96, Math.max(12, Math.round((sum / rows.length) * 100)));
}

/** Formats the subtitle for the Nearly there screen when one or more accounts need sign-in. */
export function formatNeedsSignInSubtitle(
  targets: ReadonlyArray<{ readonly label: string }>,
): string {
  const names = targets.map((target) => target.label);
  if (names.length === 1) {
    return `${names[0] ?? "An account"} needs you to sign in again. Everything else is ready.`;
  }
  const joined = `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;
  return `${joined} need you to sign in again. Everything else is ready.`;
}

/** Formats the subtitle when one or more sources failed or lost permission during setup. */
export function formatProblemSubtitle(
  rows: ReadonlyArray<{ readonly title: string; readonly notice?: string | undefined }>,
): string {
  const firstNotice = rows.find((row) => row.notice !== undefined)?.notice;
  if (firstNotice !== undefined) return firstNotice;
  const names = rows.map((row) => row.title);
  if (names.length === 1) {
    return `${names[0] ?? "A source"} could not finish syncing. You can keep going and fix it later in Settings.`;
  }
  const joined = `${names.slice(0, -1).join(", ")} and ${names.at(-1) ?? ""}`;
  return `${joined} could not finish syncing. You can keep going and fix them later in Settings.`;
}
