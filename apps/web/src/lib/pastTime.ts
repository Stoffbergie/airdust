// @effect-diagnostics globalDate:off
import { addDays, formatDateKeyDisplay, getNowMarker, toDateKey } from "./calendarDates.ts";

/** Formats a past date in local time, e.g. `17 Dec 2026`. */
export function formatPastDate(timestampMs: number): string {
  return formatDateKeyDisplay(toDateKey(timestampMs, false));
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
