// @effect-diagnostics globalDate:off
import { formatDateKeyDisplay, formatDateKeyParts, getCalendarMonthMeta } from "./calendarDates.ts";

function toLocalDateKey(timestampMs: number): string {
  const date = new Date(timestampMs);
  return formatDateKeyParts(date.getFullYear(), date.getMonth(), date.getDate());
}

/** Formats a past date in local time, e.g. `17 Dec 2026`. */
export function formatPastDate(timestampMs: number): string {
  return formatDateKeyDisplay(toLocalDateKey(timestampMs));
}

/** Formats a past moment as `14:05` today, `Yesterday`, or its date. */
export function formatPastTime(timestampMs: number, nowMs = Date.now()): string {
  const dateKey = toLocalDateKey(timestampMs);
  if (dateKey === toLocalDateKey(nowMs)) {
    return getCalendarMonthMeta(timestampMs, false).nowLabel;
  }
  const now = new Date(nowMs);
  const yesterdayMs = now.setDate(now.getDate() - 1);
  return dateKey === toLocalDateKey(yesterdayMs) ? "Yesterday" : formatPastDate(timestampMs);
}
