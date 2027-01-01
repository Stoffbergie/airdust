// @effect-diagnostics globalDate:off
import { formatClock, formatDayLabel } from "@airdust/shared/inbox/inboxTime";

import {
  addDays,
  formatDateKeyDisplay,
  getNowMarker,
  toDateKey,
} from "../../modules/calendar/times/calendarDates.ts";

/** Formats a past date in local time, e.g. `17 Dec 2026`. */
function formatPastDate(timestampMs: number): string {
  return formatDateKeyDisplay(toDateKey(timestampMs, false));
}

const WEEKDAY = new Intl.DateTimeFormat("en-GB", { weekday: "long" });
const MONTH = new Intl.DateTimeFormat("en-GB", { month: "long" });
const WEEK_MS = 6 * 24 * 60 * 60 * 1000;

/** Formats when a message came in, e.g. `Today, 14:05`, `Friday, 14:05` or `Tue 1 Dec, 14:05`. */
export function formatReceivedAt(timestampMs: number, nowMs = Date.now()): string {
  const day = formatDayLabel(timestampMs, nowMs);
  const isNamed = day === "Today" || day === "Yesterday";
  const isThisWeek = timestampMs < nowMs && nowMs - timestampMs < WEEK_MS;
  const label = isThisWeek && !isNamed ? WEEKDAY.format(timestampMs) : day;
  return `${label}, ${formatClock(timestampMs)}`;
}

/** Formats a moment in full, e.g. `Tuesday 8 December 2026, 09:42`. The year is left out this year. */
export function formatFullMoment(timestampMs: number, nowMs = Date.now()): string {
  const date = new Date(timestampMs);
  const isThisYear = date.getFullYear() === new Date(nowMs).getFullYear();
  const day = `${WEEKDAY.format(date)} ${String(date.getDate())} ${MONTH.format(date)}`;
  const year = isThisYear ? "" : ` ${String(date.getFullYear())}`;
  return `${day}${year}, ${formatClock(timestampMs)}`;
}

const LONG_DATE = new Intl.DateTimeFormat("en-GB", { dateStyle: "long" });

/** Formats the days from one moment to another, e.g. `8 December 2026` or `4 to 8 December 2026`. */
export function formatDays(fromMs: number, toMs: number): string {
  return LONG_DATE.formatRange(fromMs, toMs).replace(/\s*–\s*/, " to ");
}

/** Formats a past moment as `14:05` today, `Yesterday`, or its date. */
export function formatPastTime(timestampMs: number, nowMs = Date.now()): string {
  const dateKey = toDateKey(timestampMs, false);
  const todayKey = toDateKey(nowMs, false);
  if (dateKey === todayKey) {
    return getNowMarker(timestampMs, false).label;
  }
  return dateKey === addDays(todayKey, -1) ? "Yesterday" : formatPastDate(timestampMs);
}
