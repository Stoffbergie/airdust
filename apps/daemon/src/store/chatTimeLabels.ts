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
