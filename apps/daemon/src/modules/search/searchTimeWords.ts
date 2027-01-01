// @effect-diagnostics globalDate:off
import { timeOnDay } from "@airdust/shared/inbox/inboxTime";

/** A stretch of time, up to but not including its end. */
export interface TimeRange {
  readonly fromMs: number;
  readonly toMs: number;
}

/** The moment a search is made, and whose days it counts in. */
export interface SearchClock {
  readonly nowMs: number;
  readonly useUtc: boolean;
}

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];
const DAY_OFFSETS: Record<string, number> = { yesterday: -1, today: 0, tomorrow: 1 };
const STEPS: Record<string, number> = { last: -1, this: 0, next: 1 };

const DAY_WORDS = /^(today|yesterday|tomorrow)$/;
const SPAN_WORDS = /^(this|last|next) (week|month)$/;
const MONTH_WORDS = new RegExp(`^in (${MONTHS.join("|")})(?: (\\d{4}))?$`);
const WEEKDAY_WORDS = new RegExp(`^(?:(on|last|next) )?(${WEEKDAYS.join("|")})$`);

/** The most words that together name a time, as in "in march 2025". */
export const MAX_TIME_WORDS = 3;

function readToday({ nowMs, useUtc }: SearchClock) {
  const now = new Date(nowMs);
  return useUtc
    ? { year: now.getUTCFullYear(), month: now.getUTCMonth(), weekday: now.getUTCDay() }
    : { year: now.getFullYear(), month: now.getMonth(), weekday: now.getDay() };
}

function daysFromToday(clock: SearchClock, first: number, count = 1): TimeRange {
  return {
    fromMs: timeOnDay(clock.nowMs, { dayOffset: first }, clock.useUtc),
    toMs: timeOnDay(clock.nowMs, { dayOffset: first + count }, clock.useUtc),
  };
}

function wholeMonth(year: number, month: number, useUtc: boolean): TimeRange {
  const startOf = (index: number) =>
    useUtc ? Date.UTC(year, index, 1) : new Date(year, index, 1).getTime();
  return { fromMs: startOf(month), toMs: startOf(month + 1) };
}

function readSpan(step: number, unit: string, clock: SearchClock): Array<TimeRange> {
  const { year, month, weekday } = readToday(clock);
  if (unit === "month") return [wholeMonth(year, month + step, clock.useUtc)];
  const daysSinceMonday = (weekday + 6) % 7;
  return [daysFromToday(clock, step * 7 - daysSinceMonday, 7)];
}

/** A month without a year is the latest one, and for what is planned also the one to come. */
function readMonth(name: string, year: string | undefined, clock: SearchClock): Array<TimeRange> {
  const index = MONTHS.indexOf(name);
  if (year !== undefined) return [wholeMonth(Number(year), index, clock.useUtc)];
  const today = readToday(clock);
  const latestYear = index > today.month ? today.year - 1 : today.year;
  return [latestYear, latestYear + 1].map((each) => wholeMonth(each, index, clock.useUtc));
}

/** A weekday is the latest one, today included, and for what is planned also the one to come. */
function readWeekday(step: string | undefined, name: string, clock: SearchClock) {
  const daysSince = (readToday(clock).weekday - WEEKDAYS.indexOf(name) + 7) % 7;
  const coming = daysFromToday(clock, 7 - daysSince);
  if (step === "next") return [coming];
  if (step === "last") return [daysFromToday(clock, daysSince === 0 ? -7 : -daysSince)];
  const latest = daysFromToday(clock, -daysSince);
  return [latest, coming];
}

/** Reads the time that some words name, like "last week". The words are folded already. */
export function readTimeWords(
  words: string,
  clock: SearchClock,
): ReadonlyArray<TimeRange> | undefined {
  const day = DAY_WORDS.exec(words)?.[1];
  if (day !== undefined) return [daysFromToday(clock, DAY_OFFSETS[day] ?? 0)];
  const span = SPAN_WORDS.exec(words);
  if (span !== null) return readSpan(STEPS[span[1] ?? ""] ?? 0, span[2] ?? "", clock);
  const month = MONTH_WORDS.exec(words);
  if (month !== null) return readMonth(month[1] ?? "", month[2], clock);
  const weekday = WEEKDAY_WORDS.exec(words);
  if (weekday !== null) return readWeekday(weekday[1], weekday[2] ?? "", clock);
  return undefined;
}
