// @effect-diagnostics globalDate:off
import { addDays, parseDateKey, toDateKey } from "./calendarDates.ts";
import type { Clock } from "./useClock.ts";

export const MINUTES_PER_DAY = 1_440;

/** A moment as a person says it: a day and a time on the clock. */
export interface DayTime {
  readonly dateKey: string;
  /** Minutes after midnight. */
  readonly minutes: number;
}

/** The day and time an instant has, in the zone the calendar is shown in. */
export function toDayTime(ms: number, useUtc: boolean): DayTime {
  const date = new Date(ms);
  const minutes = useUtc
    ? date.getUTCHours() * 60 + date.getUTCMinutes()
    : date.getHours() * 60 + date.getMinutes();
  return { dateKey: toDateKey(ms, useUtc), minutes };
}

/** The instant of a day and time, in the zone the calendar is shown in. */
export function toInstant({ dateKey, minutes }: DayTime, useUtc: boolean): number {
  const { year, monthIndex, day } = parseDateKey(dateKey);
  return useUtc
    ? Date.UTC(year, monthIndex, day, 0, minutes)
    : new Date(year, monthIndex, day, 0, minutes).getTime();
}

export function isPast(dayTime: DayTime, { nowMs, useUtc }: Clock): boolean {
  return toInstant(dayTime, useUtc) <= nowMs;
}

/** Moves a time by minutes, into the next day where that is needed. */
export function addMinutes({ dateKey, minutes }: DayTime, more: number): DayTime {
  const total = minutes + more;
  return {
    dateKey: addDays(dateKey, Math.floor(total / MINUTES_PER_DAY)),
    minutes: ((total % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY,
  };
}

/** The first whole or half hour that is at least half an hour away. */
export function findNextHalfHour(now: DayTime): DayTime {
  return addMinutes({ ...now, minutes: 0 }, Math.ceil((now.minutes + 30) / 30) * 30);
}

export function formatMinutes(minutes: number): string {
  const hour = Math.floor(minutes / 60) % 24;
  return `${String(hour).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}
