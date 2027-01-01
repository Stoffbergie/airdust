import type { SearchResultView } from "@airdust/contracts";
import { formatClock, timeOnDay } from "@airdust/shared/inbox/inboxTime";

import { formatDateKeyDisplay, parseDateKey, toDateKey } from "../calendar/times/calendarDates.ts";

const DAY_MS = 86_400_000;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

const FULL_WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

/** The clock of the workspace, which stands still in the demo. */
export interface SearchClock {
  readonly nowMs: number;
  readonly useUtc: boolean;
}

function formatDay(atMs: number, { nowMs, useUtc }: SearchClock): string {
  const dateKey = toDateKey(atMs, useUtc);
  const { year, day, monthShort } = parseDateKey(dateKey);
  const isThisYear = parseDateKey(toDateKey(nowMs, useUtc)).year === year;
  return isThisYear ? `${String(day)} ${monthShort}` : formatDateKeyDisplay(dateKey);
}

/** The day something was: `Today`, `Yesterday`, `Monday` or `3 Dec`. */
export function nameRecentDay(atMs: number, clock: SearchClock): string {
  const { nowMs, useUtc } = clock;
  const daysAgo = Math.round((timeOnDay(nowMs, {}, useUtc) - timeOnDay(atMs, {}, useUtc)) / DAY_MS);
  if (daysAgo <= 0) return "Today";
  if (daysAgo === 1) return "Yesterday";
  if (daysAgo > 6) return formatDay(atMs, clock);
  return FULL_WEEKDAYS[parseDateKey(toDateKey(atMs, useUtc)).weekday] ?? formatDay(atMs, clock);
}

/** When something is, as short as it can be: `10:30`, `Yesterday`, `Thu 10:30` or `3 Dec`. */
export function formatResultTime(
  { kind, atMs, isAllDay = false }: SearchResultView,
  clock: SearchClock,
): string {
  if (atMs === undefined) return "";
  const { nowMs, useUtc } = clock;
  const daysAhead = Math.round(
    (timeOnDay(atMs, {}, useUtc) - timeOnDay(nowMs, {}, useUtc)) / DAY_MS,
  );
  const time = isAllDay ? "" : ` ${formatClock(atMs, useUtc)}`;
  const eventTime = kind === "event" ? time : "";
  if (daysAhead === 0) return isAllDay ? "Today" : time.trim();
  if (daysAhead === -1) return `Yesterday${eventTime}`;
  if (daysAhead === 1) return `Tomorrow${time}`;
  if (daysAhead > 1 && daysAhead < 7) {
    const { weekday } = parseDateKey(toDateKey(atMs, useUtc));
    return `${WEEKDAYS[weekday] ?? "Sun"}${time}`;
  }
  return `${formatDay(atMs, clock)}${eventTime}`;
}
