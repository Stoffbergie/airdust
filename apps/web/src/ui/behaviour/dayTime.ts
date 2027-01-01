// @effect-diagnostics globalDate:off
import { addDays, parseDateKey, toDateKey } from "../../modules/calendar/times/calendarDates.ts";
import type { Clock } from "./useClock.ts";

export const MINUTES_PER_DAY = 1_440;
const HOUR_MS = 3_600_000;
const FALLBACK_PROBE_MS = 3 * HOUR_MS;

function findFallbackShiftMs(ms: number, useUtc: boolean, direction: 1 | -1): number {
  if (useUtc) return 0;
  const current = new Date(ms).getTimezoneOffset();
  const other = new Date(ms + direction * FALLBACK_PROBE_MS).getTimezoneOffset();
  const deltaMin = direction === 1 ? other - current : current - other;
  return deltaMin > 0 ? deltaMin * 60_000 : 0;
}

/** A moment as a person says it: a day and a time on the clock. */
export interface DayTime {
  readonly dateKey: string;
  /** Minutes after midnight. */
  readonly minutes: number;
  /** Set for the second time, in the night that the clock is set back and shows an hour twice. */
  readonly isSecondTime?: true;
}

function readShownClock(ms: number, useUtc: boolean): DayTime {
  const date = new Date(ms);
  const minutes = useUtc
    ? date.getUTCHours() * 60 + date.getUTCMinutes()
    : date.getHours() * 60 + date.getMinutes();
  return { dateKey: toDateKey(ms, useUtc), minutes };
}

/** The day and time an instant has, in the zone the calendar is shown in. */
export function toDayTime(ms: number, useUtc: boolean): DayTime {
  const shown = readShownClock(ms, useUtc);
  const shiftMs = findFallbackShiftMs(ms, useUtc, -1);
  if (shiftMs === 0) return shown;
  const before = readShownClock(ms - shiftMs, useUtc);
  const isSecondTime = before.dateKey === shown.dateKey && before.minutes === shown.minutes;
  return isSecondTime ? { ...shown, isSecondTime } : shown;
}

/** Whether this instant's wall-clock time occurs twice on a DST fall-back day. */
export function isRepeatedWallTime(ms: number, useUtc: boolean): boolean {
  if (useUtc) return false;
  if (toDayTime(ms, false).isSecondTime === true) return true;
  const shiftMs = findFallbackShiftMs(ms, false, 1);
  return shiftMs > 0 && toDayTime(ms + shiftMs, false).isSecondTime === true;
}

function readWallClock({ dateKey, minutes }: DayTime, useUtc: boolean): number {
  const { year, monthIndex, day } = parseDateKey(dateKey);
  return useUtc
    ? Date.UTC(year, monthIndex, day, 0, minutes)
    : new Date(year, monthIndex, day, 0, minutes).getTime();
}

/**
 * The instant of a day and time, in the zone the calendar is shown in. In the night that the clock
 * is set back it shows some times twice. Then it is the second one when that is said, or when the
 * first one is over.
 */
export function toInstant(dayTime: DayTime, { nowMs, useUtc }: Clock): number {
  const first = readWallClock(dayTime, useUtc);
  const shiftMs = findFallbackShiftMs(first, useUtc, 1);
  if (shiftMs === 0) return first;
  const again = first + shiftMs;
  const isShownTwice =
    toDayTime(again, useUtc).minutes === dayTime.minutes &&
    toDateKey(again, useUtc) === dayTime.dateKey;
  const isSecond = dayTime.isSecondTime === true || first <= nowMs;
  return isShownTwice && isSecond ? again : first;
}

/** The time as the clock will show it. It skips an hour in the night that it is set forward. */
export function toShownTime(dayTime: DayTime, clock: Clock): DayTime {
  return toDayTime(toInstant(dayTime, clock), clock.useUtc);
}

export function isPast(dayTime: DayTime, clock: Clock): boolean {
  return toInstant(dayTime, clock) <= clock.nowMs;
}

/** Moves a time by minutes, into the next day where that is needed. */
export function addMinutes({ dateKey, minutes }: DayTime, more: number): DayTime {
  const total = minutes + more;
  return {
    dateKey: addDays(dateKey, Math.floor(total / MINUTES_PER_DAY)),
    minutes: ((total % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY,
  };
}

/** The day and time that is so many minutes after the start of a day, also when that is the next. */
export function onDay(dateKey: string, minutes: number): DayTime {
  return addMinutes({ dateKey, minutes: 0 }, minutes);
}

/** The first whole or half hour that is at least half an hour away. */
export function findNextHalfHour(now: DayTime): DayTime {
  return addMinutes({ ...now, minutes: 0 }, Math.ceil((now.minutes + 30) / 30) * 30);
}

export function formatMinutes(minutes: number): string {
  const hour = Math.floor(minutes / 60) % 24;
  return `${String(hour).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}
