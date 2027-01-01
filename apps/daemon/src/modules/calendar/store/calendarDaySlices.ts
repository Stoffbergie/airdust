// @effect-diagnostics globalDate:off
import type { CalendarEventView, WorkspaceSnapshot } from "@airdust/contracts";
import { isAllDayLike, isAttended } from "@airdust/shared/calendar/calendarLayout";
import { findVideoCallUrl } from "@airdust/shared/calendar/calendarLinks";

import { formatHour } from "../../../store/queryRows.ts";
import { describeEvent } from "./describeEvent.ts";

const JOIN_LATE_MS = 15 * 60_000;
const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

/** Calendar date and clock position of an instant in the zone the calendar is shown in. */
export function toWallClock(ts: number, useUtc: boolean) {
  const d = new Date(ts);
  const year = useUtc ? d.getUTCFullYear() : d.getFullYear();
  const monthIndex = useUtc ? d.getUTCMonth() : d.getMonth();
  const day = useUtc ? d.getUTCDate() : d.getDate();
  const hour =
    (useUtc ? d.getUTCHours() : d.getHours()) + (useUtc ? d.getUTCMinutes() : d.getMinutes()) / 60;
  return {
    year,
    monthIndex,
    day,
    hour,
    monthLabel: MONTH_NAMES[monthIndex] ?? "Jan",
    dayLabel: DAY_NAMES[useUtc ? d.getUTCDay() : d.getDay()] ?? "Sun",
    dateKey: `${String(year)}-${String(monthIndex + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
  };
}

/** Midnight at the start of the day holding `ts`, moved by whole calendar days. */
export function startOfDay(ts: number, useUtc: boolean, addDays = 0): number {
  const { year, monthIndex, day } = toWallClock(ts, useUtc);
  return useUtc
    ? Date.UTC(year, monthIndex, day + addDays)
    : new Date(year, monthIndex, day + addDays).getTime();
}

/** Labels the times of a whole event. The start date is always shown next to this label. */
export function formatEventTimeRange(
  ev: Pick<CalendarEventView, "startAt" | "endAt" | "isAllDay">,
  useUtc: boolean,
): string {
  if (ev.isAllDay) return "All day";
  const end = toWallClock(ev.endAt, useUtc);
  const endDate = isAllDayLike(ev) ? `${end.dayLabel} ${String(end.day)} ${end.monthLabel} ` : "";
  return `${formatHour(toWallClock(ev.startAt, useUtc).hour)} – ${endDate}${formatHour(end.hour)}`;
}

function sliceForDay(
  ev: CalendarEventView,
  dayStart: number,
  dayEnd: number,
  useUtc: boolean,
): CalendarEventView {
  const date = toWallClock(dayStart, useUtc);
  const startHour = toWallClock(Math.max(ev.startAt, dayStart), useUtc).hour;
  const endHour = ev.endAt < dayEnd ? toWallClock(ev.endAt, useUtc).hour : 24;
  const endsToday = ev.startAt < dayStart && ev.endAt <= dayEnd && !ev.isAllDay;
  return {
    ...ev,
    dayOfMonth: date.day,
    dateKey: date.dateKey,
    dayLabel: date.dayLabel,
    startHour,
    durationMinutes: Math.max(0, Math.round((endHour - startHour) * 60)),
    timeRange: endsToday ? `until ${formatHour(endHour)}` : ev.timeRange,
  };
}

/** Cuts an event into one piece per calendar day inside the range. */
export function sliceEventByDay(
  ev: CalendarEventView,
  range: { readonly startMs: number; readonly endMs: number; readonly useUtc: boolean },
): Array<CalendarEventView> {
  const { useUtc } = range;
  const lastInstant = Math.min(Math.max(ev.startAt, ev.endAt - 1), range.endMs - 1);
  const slices: Array<CalendarEventView> = [];
  let dayStart = startOfDay(Math.max(ev.startAt, range.startMs), useUtc);
  while (dayStart <= lastInstant) {
    const dayEnd = startOfDay(dayStart, useUtc, 1);
    slices.push(sliceForDay(ev, dayStart, dayEnd, useUtc));
    dayStart = dayEnd;
  }
  return slices;
}

function canStillJoin(ev: CalendarEventView, nowMs: number): boolean {
  const hasJustStarted = ev.startAt > nowMs - JOIN_LATE_MS && ev.endAt > nowMs;
  return hasJustStarted && findVideoCallUrl(ev) !== undefined;
}

/**
 * The next timed event, with the day named when it is not today. A call that has just started still
 * counts, for whoever is late.
 */
export function findNextEvent(
  events: ReadonlyArray<CalendarEventView>,
  nowMs: number,
  options: { readonly useUtc: boolean; readonly ownAddresses: ReadonlySet<string> },
): WorkspaceSnapshot["nextUpcomingEvent"] {
  const { useUtc } = options;
  const next = events.find(
    (ev) => (ev.startAt > nowMs || canStillJoin(ev, nowMs)) && isAttended(ev) && !ev.isAllDay,
  );
  if (next === undefined) return undefined;
  const fullDurationMinutes = Math.max(0, Math.round((next.endAt - next.startAt) / 60_000));
  const shown = {
    eventId: next.id,
    id: next.id,
    accountId: next.accountId,
    title: next.title,
    note: describeEvent({ ...next, durationMinutes: fullDurationMinutes }, options.ownAddresses),
    startAt: next.startAt,
    endAt: next.endAt,
    joinUrl: findVideoCallUrl(next),
  };
  const start = toWallClock(next.startAt, useUtc);
  const time = formatHour(start.hour);
  if (start.dateKey === toWallClock(nowMs, useUtc).dateKey) {
    return { ...shown, timeLabel: time };
  }
  const tomorrow = toWallClock(startOfDay(nowMs, useUtc, 1), useUtc);
  const day =
    start.dateKey === tomorrow.dateKey
      ? "tomorrow"
      : `on ${start.dayLabel} ${String(start.day)} ${start.monthLabel}`;
  return { ...shown, timeLabel: `${time} ${day}` };
}
