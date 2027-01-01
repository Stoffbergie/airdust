// @effect-diagnostics globalDate:off
import type { CalendarEventItem } from "../../../workspace/workspaceTypes.ts";
import { toDateKey } from "../times/calendarDates.ts";

const LAST_SECOND_MS = 1_000;
const DAY_MS = 86_400_000;

/** When an event starts and ends. */
export type EventSpan = Pick<CalendarEventItem, "startAt" | "endAt" | "isAllDay">;

/** The clock time of an instant, such as `09:00`. */
export function toClock(ms: number, useUtc: boolean): string {
  const d = new Date(ms);
  const hours = useUtc ? d.getUTCHours() : d.getHours();
  const minutes = useUtc ? d.getUTCMinutes() : d.getMinutes();
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

/** The instant of a date and clock time, such as `2026-12-22` and `09:00`. */
export function toTimestamp(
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
