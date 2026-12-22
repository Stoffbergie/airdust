// @effect-diagnostics globalDate:off
import { formatDateKeyDisplay, formatDateKeyParts } from "./calendarDates.ts";
import type { CalendarEventItem } from "./workspaceTypes.ts";

const LAST_SECOND_MS = 1_000;
const DAY_MS = 86_400_000;

/** Date and clock values shown in the event editor. */
interface EventTimeFields {
  readonly startDateKey: string;
  readonly startTime: string;
  readonly endDateKey: string;
  readonly endTime: string;
}

/** When an event starts and ends. */
export type EventSpan = Pick<CalendarEventItem, "startAt" | "endAt" | "isAllDay">;

function toDateKey(ms: number, useUtc: boolean): string {
  const d = new Date(ms);
  return useUtc
    ? formatDateKeyParts(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
    : formatDateKeyParts(d.getFullYear(), d.getMonth(), d.getDate());
}

function toClock(ms: number, useUtc: boolean): string {
  const d = new Date(ms);
  const hours = useUtc ? d.getUTCHours() : d.getHours();
  const minutes = useUtc ? d.getUTCMinutes() : d.getMinutes();
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function toTimestamp(
  dateKey: string,
  clock: string,
  options: { readonly useUtc: boolean; readonly addDays?: number },
): number {
  const [year = Number.NaN, month = Number.NaN, day = Number.NaN] = dateKey.split("-").map(Number);
  const [hours = Number.NaN, minutes = Number.NaN] = clock.split(":").map(Number);
  const dayNumber = day + (options.addDays ?? 0);
  return options.useUtc
    ? Date.UTC(year, month - 1, dayNumber, hours, minutes)
    : new Date(year, month - 1, dayNumber, hours, minutes).getTime();
}

function lastDateKey(ev: EventSpan, useUtc: boolean): string {
  return toDateKey(ev.endAt === ev.startAt ? ev.endAt : ev.endAt - 1, useUtc);
}

function moveByDays(ms: number, days: number, useUtc: boolean): number {
  return toTimestamp(toDateKey(ms, useUtc), toClock(ms, useUtc), { useUtc, addDays: days });
}

/** The times the editor starts from. An all-day event gets hours to use once it is not all day. */
export function toEditedTimes(ev: EventSpan, useUtc: boolean): EventSpan {
  const { startAt, endAt, isAllDay } = ev;
  if (!isAllDay) return { startAt, endAt, isAllDay };
  return {
    startAt: toTimestamp(toDateKey(startAt, useUtc), "09:00", { useUtc }),
    endAt: toTimestamp(lastDateKey(ev, useUtc), "10:00", { useUtc }),
    isAllDay,
  };
}

/** What the editor shows for these times. An all-day event shows the last day it covers. */
export function toEventTimeFields(times: EventSpan, useUtc: boolean): EventTimeFields {
  return {
    startDateKey: toDateKey(times.startAt, useUtc),
    startTime: toClock(times.startAt, useUtc),
    endDateKey: times.isAllDay ? lastDateKey(times, useUtc) : toDateKey(times.endAt, useUtc),
    endTime: toClock(times.endAt, useUtc),
  };
}

/**
 * Turns edited times into the times to save. All-day events end in the last second of their last
 * day.
 */
export function toEventSpan(times: EventSpan, useUtc: boolean): EventSpan {
  if (!times.isAllDay) return times;
  return {
    startAt: toTimestamp(toDateKey(times.startAt, useUtc), "00:00", { useUtc }),
    endAt:
      toTimestamp(lastDateKey(times, useUtc), "00:00", { useUtc, addDays: 1 }) - LAST_SECOND_MS,
    isAllDay: true,
  };
}

/** Moves the start and keeps the length of the event. */
export function moveEventStart(
  times: EventSpan,
  next: { readonly dateKey: string; readonly time: string },
  useUtc: boolean,
): EventSpan {
  if (times.isAllDay) {
    const startDateKey = toDateKey(times.startAt, useUtc);
    const days = (Date.parse(next.dateKey) - Date.parse(startDateKey)) / DAY_MS;
    return {
      ...times,
      startAt: moveByDays(times.startAt, days, useUtc),
      endAt: moveByDays(times.endAt, days, useUtc),
    };
  }
  const startAt = toTimestamp(next.dateKey, next.time, { useUtc });
  return { ...times, startAt, endAt: times.endAt + startAt - times.startAt };
}

/** Moves the end and leaves the start alone. The date of an all-day event is the last it covers. */
export function moveEventEnd(
  times: EventSpan,
  next: { readonly dateKey: string; readonly time: string },
  useUtc: boolean,
): EventSpan {
  const endsAtMidnight = times.isAllDay && next.time === "00:00";
  const endAt = toTimestamp(next.dateKey, next.time, { useUtc, addDays: endsAtMidnight ? 1 : 0 });
  return { ...times, endAt };
}

/** Describes when an event happens, such as `23 Dec 2026, 22:00 – 24 Dec 2026, 06:00`. */
export function formatEventWhen(ev: EventSpan, useUtc: boolean): string {
  const startKey = toDateKey(ev.startAt, useUtc);
  const endKey = lastDateKey(ev, useUtc);
  const startDay = formatDateKeyDisplay(startKey);
  if (ev.isAllDay) {
    return startKey === endKey
      ? `${startDay} · All day`
      : `${startDay} – ${formatDateKeyDisplay(endKey)}`;
  }
  const startClock = toClock(ev.startAt, useUtc);
  const endClock = toClock(ev.endAt, useUtc);
  if (startKey === endKey) {
    return `${startDay} · ${startClock} – ${endClock}`;
  }
  return `${startDay}, ${startClock} – ${formatDateKeyDisplay(toDateKey(ev.endAt, useUtc))}, ${endClock}`;
}
