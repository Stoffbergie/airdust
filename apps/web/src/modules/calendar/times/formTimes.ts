// @effect-diagnostics globalDate:off
import { type EventSpan, moveEventStart, toTimestamp } from "../views/calendarEventTimes.ts";
import { addDays, parseDateKey, toDateKey } from "./calendarDates.ts";

export const MINUTE_MS = 60_000;
const DAY_MINUTES = 24 * 60;
const LONG_DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Writes minutes since midnight as a clock time, also when they run into the next day. */
export function formatMinute(minute: number): string {
  const inDay = ((minute % DAY_MINUTES) + DAY_MINUTES) % DAY_MINUTES;
  return `${String(Math.floor(inDay / 60)).padStart(2, "0")}:${String(inDay % 60).padStart(2, "0")}`;
}

/** Writes a length, such as `45 min` or `1 h 30`. */
export function formatLength(minutes: number): string {
  if (minutes < 60) return `${String(minutes)} min`;
  const rest = minutes % 60;
  return `${String(Math.floor(minutes / 60))} h${rest === 0 ? "" : ` ${String(rest)}`}`;
}

/** The instant of a number of minutes after midnight of a day, by the clock on the wall. */
export function atMinute(dateKey: string, minute: number, useUtc: boolean): number {
  const day = addDays(dateKey, Math.floor(minute / DAY_MINUTES));
  return toTimestamp(day, formatMinute(minute), { useUtc });
}

/** Minutes between midnight of a day and an instant, by the clock on the wall. */
export function toMinute(ms: number, dateKey: string, useUtc: boolean): number {
  const date = new Date(ms);
  const clock = useUtc
    ? date.getUTCHours() * 60 + date.getUTCMinutes()
    : date.getHours() * 60 + date.getMinutes();
  const days = (Date.parse(toDateKey(ms, useUtc)) - Date.parse(dateKey)) / 86_400_000;
  return clock + days * DAY_MINUTES;
}

/** Names a day the way a person would, short enough for a button. */
export function nameDay(dateKey: string, todayKey: string, size: "short" | "long"): string {
  if (dateKey === todayKey) return "Today";
  if (dateKey === addDays(todayKey, 1)) return "Tomorrow";
  if (dateKey === addDays(todayKey, -1)) return "Yesterday";
  const { weekday, day, monthShort, monthName, year } = parseDateKey(dateKey);
  const suffix = year === parseDateKey(todayKey).year ? "" : ` ${String(year)}`;
  const name = LONG_DAYS[weekday] ?? "";
  return size === "short"
    ? `${name.slice(0, 3)} ${String(day)} ${monthShort}${suffix}`
    : `${name} ${String(day)} ${monthName}${suffix}`;
}

/** Names a moment nearby, such as `Tomorrow 13:00` or `Thu 12:00`. */
export function nameMoment(ms: number, todayKey: string, useUtc: boolean): string {
  const dateKey = toDateKey(ms, useUtc);
  const day = nameDay(dateKey, todayKey, "short");
  const isNear = dateKey >= todayKey && dateKey < addDays(todayKey, 7);
  return `${isNear ? (day.split(" ")[0] ?? day) : day} ${formatMinute(toMinute(ms, dateKey, useUtc))}`;
}

/** Moves an event to another day and keeps its time of day and length. */
export function moveToDay(times: EventSpan, dateKey: string, useUtc: boolean): EventSpan {
  const startKey = toDateKey(times.startAt, useUtc);
  const time = formatMinute(toMinute(times.startAt, startKey, useUtc));
  return moveEventStart(times, { dateKey, time }, useUtc);
}

/** Puts the start somewhere else and keeps the length. */
export function moveStartTo(times: EventSpan, startAt: number): EventSpan {
  return { ...times, startAt, endAt: startAt + times.endAt - times.startAt };
}
