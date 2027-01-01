import type { CalendarRepeat, NewCalendarRepeat } from "@airdust/contracts";

import { parseDateKey } from "../times/calendarDates.ts";
import { formatMinute } from "../times/formTimes.ts";

const HOUR = 60;
const DAY = 24 * HOUR;
/** Nine in the morning on the day before, for an event that takes the whole day. */
export const DAY_BEFORE_AT_NINE = DAY - 9 * HOUR;
export const TEN_MINUTES = 10;

const TIMED_REMINDERS: ReadonlyArray<number | null> = [TEN_MINUTES, HOUR, DAY, null];
const ALL_DAY_REMINDERS: ReadonlyArray<number | null> = [DAY_BEFORE_AT_NINE, null];
const SHORT_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function countDays(days: number): string {
  if (days === 0) return "On the day";
  if (days === 1) return "The day before";
  if (days === 7) return "The week before";
  if (days === -1) return "The day after";
  if (days < -1) return `${String(-days)} days after`;
  return `${String(days)} days before`;
}

function describeAllDayReminder(minutes: number): string {
  return `${countDays(Math.ceil(minutes / DAY))}, ${formatMinute(-minutes)}`;
}

/** Says when a reminder comes, such as `10 min before`. */
export function describeReminder(minutes: number | null, isAllDay: boolean): string {
  if (minutes === null) return "No reminder";
  if (isAllDay) return describeAllDayReminder(minutes);
  if (minutes === 0) return "When it starts";
  if (minutes % DAY === 0) return countDays(minutes / DAY);
  const [size, side] = [Math.abs(minutes), minutes < 0 ? "after" : "before"];
  if (size % HOUR !== 0) return `${String(size)} min ${side}`;
  return size === HOUR ? `1 hour ${side}` : `${String(size / HOUR)} hours ${side}`;
}

/** The same in as few words as fit beside the others, such as `10 min`. */
export function describeReminderBriefly(minutes: number | null, isAllDay: boolean): string {
  if (minutes === null) return "None";
  const isDays = minutes > 0 && minutes % DAY === 0;
  if (isAllDay || !isDays) return describeReminder(minutes, isAllDay).replace(/ before$/, "");
  return minutes === DAY ? "1 day" : `${String(minutes / DAY)} days`;
}

/** The reminders to choose from, with the one that is set already. */
export function listReminders(
  chosen: number | null,
  isAllDay: boolean,
): ReadonlyArray<number | null> {
  const usual = isAllDay ? ALL_DAY_REMINDERS : TIMED_REMINDERS;
  const all = usual.includes(chosen) ? usual : [chosen, ...usual];
  return all.toSorted((a, b) => (a ?? Infinity) - (b ?? Infinity));
}

const REPEATS = ["weekly", "biweekly", "monthly"] as const;
export const NEW_REPEATS: ReadonlyArray<NewCalendarRepeat | undefined> = [undefined, ...REPEATS];

/** Says how often an event comes back, such as `Every Tue`. */
export function describeRepeat(repeats: CalendarRepeat | undefined, dateKey: string): string {
  const names: Record<CalendarRepeat, string> = {
    daily: "Every day",
    weekly: `Every ${SHORT_DAYS[parseDateKey(dateKey).weekday] ?? "week"}`,
    biweekly: "Every 2 weeks",
    monthly: "Every month",
    yearly: "Every year",
    other: "Repeats",
  };
  return repeats === undefined ? "Once" : names[repeats];
}
