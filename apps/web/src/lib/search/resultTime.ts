import type { SearchResultView } from "@airdust/contracts";
import { formatClock, timeOnDay } from "@airdust/shared/inboxTime";

import { formatDateKeyDisplay, parseDateKey, toDateKey } from "../calendarDates.ts";

const DAY_MS = 86_400_000;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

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
