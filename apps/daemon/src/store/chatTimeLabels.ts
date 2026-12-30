import { formatClock, formatDayLabel } from "@airdust/shared/inboxTime";

/** The moment chat labels are relative to, and whether to read clocks in UTC or local time. */
export interface ChatClock {
  readonly nowMs: number;
  readonly useUtc: boolean;
}

/** Clock time beside one message. */
export function formatChatMessageTime(createdAt: number, clock: ChatClock): string {
  return formatClock(createdAt, clock.useUtc);
}

/** Divider label above the first message of a day. */
export function formatChatDayLabel(createdAt: number, clock: ChatClock): string {
  return formatDayLabel(Math.min(createdAt, clock.nowMs), clock.nowMs, clock.useUtc);
}

/** Last activity beside a conversation in a list. */
export function formatChatActivityTime(
  lastActivityMs: number | null | undefined,
  clock: ChatClock,
): string {
  if (lastActivityMs === null || lastActivityMs === undefined) return "";
  const dayLabel = formatChatDayLabel(lastActivityMs, clock);
  if (dayLabel === "Today") return formatChatMessageTime(lastActivityMs, clock);
  if (dayLabel === "Yesterday") return dayLabel;
  return dayLabel.split(" ").slice(1).join(" ");
}

/** A past moment after the word since: `14:20`, `yesterday`, `23 Dec`. */
export function formatChatSince(atMs: number, clock: ChatClock): string {
  const label = formatChatActivityTime(atMs, clock);
  return label === "Yesterday" ? label.toLowerCase() : label;
}

/** A coming moment after the word until: `10:15`, `tomorrow`, `Mon 4 Jan`. */
export function formatChatUntil(atMs: number, clock: ChatClock): string {
  const dayLabel = formatDayLabel(atMs, clock.nowMs, clock.useUtc);
  if (dayLabel === "Today") return formatChatMessageTime(atMs, clock);
  return dayLabel === "Tomorrow" ? dayLabel.toLowerCase() : dayLabel;
}

/** A moment inside a sentence: `at 09:21`, `tomorrow at 10:30`, `Thu 8 Jan at 18:04`. */
export function formatChatMoment(atMs: number, clock: ChatClock): string {
  const time = `at ${formatChatMessageTime(atMs, clock)}`;
  const dayLabel = formatDayLabel(atMs, clock.nowMs, clock.useUtc);
  if (dayLabel === "Today") return time;
  const isNextToToday = dayLabel === "Yesterday" || dayLabel === "Tomorrow";
  return `${isNextToToday ? dayLabel.toLowerCase() : dayLabel} ${time}`;
}
