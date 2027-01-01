// @effect-diagnostics globalDate:off
import {
  addMinutes,
  type DayTime,
  findNextHalfHour,
  isPast,
  MINUTES_PER_DAY,
  toDayTime,
  toShownTime,
} from "../../../ui/behaviour/dayTime.ts";
import type { Clock } from "../../../ui/behaviour/useClock.ts";
import { addDays, parseDateKey, toDateKey } from "./calendarDates.ts";

const MINUTE_MS = 60_000;
const NOON = 12 * 60;

const MONTH_NAMES =
  "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const WEEKDAY_NAMES =
  "(mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs?(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)";
const MONTH_KEYS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
const WEEKDAY_KEYS = "sun mon tue wed thu fri sat".split(" ");
const DAY_NUMBER = "(\\d{1,2})(?:st|nd|rd|th)?";
const YEAR = "(?:,? (20\\d{2})(?![:.\\d]| ?[ap]m\\b))?";

const WEEKDAY = new RegExp(`\\b(?:(this|next) )?${WEEKDAY_NAMES}\\b`);
const NEXT_WEEK = /\bnext week\b/;
const PART_OF_DAY = /\b(?:in the )?(morning|afternoon|evening|night)\b/;
const HOURS_FROM_NOW =
  /\bin (half an|an?|\d{1,3}(?:[.,]\d+)?) ?(?:hours?|hrs?|h)(?![a-z])(?:( and a half)\b| ?(?:and )?(\d{1,2}) ?(?:minutes?|mins?|m)?\b)?/;
const MINUTES_FROM_NOW = /\bin (an?|\d{1,4}) ?(?:minutes?|mins?)\b/;
const CLOCK_WITH_HALF = /(?:\bat |@ ?|\b)(\d{1,2})(?:[:.](\d{2}))? ?(am|pm)\b/;
const CLOCK_WITH_MINUTES = /(?:\bat |@ ?|\b)(\d{1,2})[:.](\d{2})\b/;
const NOON_WORD = /\bnoon\b/;
const ONLY_A_CLOCK = /^(\d{1,2})(\d{2})?$/;
const JOINING_WORDS = /\b(?:at|on|the)\b|[,@]/g;

/** What a text says about something: nothing, a value, or what cannot be, such as `31 feb`. */
type Said<T> = T | "impossible" | undefined;

type Groups = ReadonlyArray<string | undefined>;

interface PartOfDay {
  readonly from: number;
  readonly until: number;
  /** The time that is meant when no hour is said. */
  readonly usual: number;
}

const PARTS_OF_DAY: Readonly<Record<string, PartOfDay>> = {
  morning: { from: 0, until: NOON, usual: 9 * 60 },
  afternoon: { from: NOON, until: 19 * 60, usual: 14 * 60 },
  evening: { from: 17 * 60, until: MINUTES_PER_DAY, usual: 18 * 60 },
  night: { from: 17 * 60, until: MINUTES_PER_DAY, usual: 19 * 60 },
};

/** Hands out a text in pieces. What is taken is gone, so no word counts twice. */
function splitWords(text: string) {
  let rest = text
    .toLowerCase()
    .replaceAll(/\s+/g, " ")
    .replace(/\btonight\b/, "today night")
    .replace(/\bthis (?=morning|afternoon|evening)/, "today ");
  return {
    take: (pattern: RegExp): Groups | undefined => {
      const match = pattern.exec(rest);
      if (match === null) return undefined;
      rest = `${rest.slice(0, match.index)},${rest.slice(match.index + match[0].length)}`;
      return match.slice(1);
    },
    /** What was not taken, without the words that only join the others. */
    readRest: () => rest.replaceAll(JOINING_WORDS, " ").trim(),
  };
}

type Words = ReturnType<typeof splitWords>;

function findDateInMonth(year: number, monthIndex: number, day: number): string | undefined {
  const dateKey = toDateKey(Date.UTC(year, monthIndex, day), true);
  return parseDateKey(dateKey).day === day ? dateKey : undefined;
}

function firstFrom(today: string, candidates: ReadonlyArray<string | undefined>): Said<string> {
  return candidates.find((date) => date !== undefined && date >= today) ?? "impossible";
}

function readDate(day: string | undefined, month = "", year: string | undefined, today: string) {
  const thisYear = parseDateKey(today).year;
  const years =
    year === undefined ? [0, 1, 2, 3, 4].map((later) => thisYear + later) : [Number(year)];
  const monthIndex = MONTH_KEYS.indexOf(month.slice(0, 3));
  return firstFrom(
    today,
    years.map((candidate) => findDateInMonth(candidate, monthIndex, Number(day))),
  );
}

function readDayOfMonth(day: string | undefined, today: string): Said<string> {
  const { year, monthIndex } = parseDateKey(today);
  return firstFrom(
    today,
    [0, 1, 2].map((months) => findDateInMonth(year, monthIndex + months, Number(day))),
  );
}

function toCount(text = ""): number {
  if (text === "half an") return 0.5;
  return /^an?$/.test(text) ? 1 : Number(text.replace(",", "."));
}

const DAY_RULES: ReadonlyArray<{
  readonly pattern: RegExp;
  readonly read: (groups: Groups, today: string) => Said<string>;
}> = [
  {
    pattern: new RegExp(`\\b${DAY_NUMBER}(?: of)? ${MONTH_NAMES}\\b${YEAR}`),
    read: ([day, month, year], today) => readDate(day, month, year, today),
  },
  {
    pattern: new RegExp(`\\b${MONTH_NAMES} ${DAY_NUMBER}\\b(?![:.]\\d)${YEAR}`),
    read: ([month, day, year], today) => readDate(day, month, year, today),
  },
  {
    pattern: /\b(\d{1,2})(?:st|nd|rd|th)\b/,
    read: ([day], today) => readDayOfMonth(day, today),
  },
  {
    pattern: /\bin (\d{1,3}|an?) (day|week)s?\b/,
    read: ([count, unit], today) => addDays(today, toCount(count) * (unit === "week" ? 7 : 1)),
  },
  { pattern: /\bday after tomorrow\b/, read: (_, today) => addDays(today, 2) },
  { pattern: /\btomorrow\b/, read: (_, today) => addDays(today, 1) },
  { pattern: /\btoday\b/, read: (_, today) => today },
];

function findWeekday(name = ""): number {
  return WEEKDAY_KEYS.indexOf(name.slice(0, 3));
}

/**
 * `friday` is the first one after today, `this friday` can also be today, and `next friday` is the
 * one in the week after this one.
 */
function readWeekday([which, name]: Groups, today: string): string {
  const { weekday } = parseDateKey(today);
  const daysFromToday = (findWeekday(name) - weekday + 7) % 7;
  if (which === "this") return addDays(today, daysFromToday);
  const daysAhead = daysFromToday || 7;
  const daysLeftInWeek = (7 - weekday) % 7;
  const isThisWeek = daysAhead <= daysLeftInWeek;
  return addDays(today, which === "next" && isThisWeek ? daysAhead + 7 : daysAhead);
}

function readDayNextWeek(weekday: Groups | undefined, today: string): string {
  const monday = addDays(today, (8 - parseDateKey(today).weekday) % 7 || 7);
  return weekday === undefined ? monday : addDays(monday, (findWeekday(weekday[1]) + 6) % 7);
}

/** Reads which day is meant. Two days that are not the same one make no day. */
function readDay(words: Words, today: string): Said<string> {
  const said = DAY_RULES.flatMap(({ pattern, read }) => {
    const groups = words.take(pattern);
    return groups === undefined ? [] : [read(groups, today)];
  });
  const isNextWeek = words.take(NEXT_WEEK) !== undefined;
  const weekday = words.take(WEEKDAY);
  if (said.length + Number(isNextWeek) > 1) return "impossible";
  if (isNextWeek) return readDayNextWeek(weekday, today);
  const [date] = said;
  if (weekday === undefined || date === "impossible") return date;
  if (date === undefined) return readWeekday(weekday, today);
  return parseDateKey(date).weekday === findWeekday(weekday[1]) ? date : "impossible";
}

/** The hours that a number can stand for. From 1 to 7 is the afternoon when nothing else is said. */
function listHours(hourText: string, half: string | undefined, part: PartOfDay | undefined) {
  const hour = Number(hourText);
  if (half !== undefined) {
    const isOnClock = hour >= 1 && hour <= 12;
    return isOnClock ? [(hour % 12) + (half === "pm" ? 12 : 0)] : [];
  }
  if (hour > 12 || hourText.startsWith("0")) return [hour];
  if (part !== undefined) return [hour, hour + 12];
  return [hour > 0 && hour < 8 ? hour + 12 : hour];
}

function readClock([hour = "", minute = "0", half]: Groups, part?: PartOfDay): Said<number> {
  const { from, until } = part ?? { from: 0, until: MINUTES_PER_DAY };
  if (Number(minute) > 59) return "impossible";
  const times = listHours(hour, half, part).map((candidate) => candidate * 60 + Number(minute));
  return times.find((time) => time >= from && time < until) ?? "impossible";
}

function readTime(words: Words, part: PartOfDay | undefined): Said<number> {
  const said = words.take(CLOCK_WITH_HALF) ?? words.take(CLOCK_WITH_MINUTES);
  if (said !== undefined) return readClock(said, part);
  if (words.take(NOON_WORD) !== undefined) return NOON;
  const rest = words.readRest();
  const onlyClock = ONLY_A_CLOCK.test(rest) ? words.take(/(\d{1,2})(\d{2})?(?!\d)/) : undefined;
  return onlyClock === undefined ? part?.usual : readClock(onlyClock, part);
}

function readMinutesFromNow(words: Words): number | undefined {
  const hours = words.take(HOURS_FROM_NOW);
  if (hours !== undefined) {
    const [count, half, minutes] = hours;
    const extra = half === undefined ? Number(minutes ?? 0) : 30;
    return Math.round(toCount(count) * 60) + extra;
  }
  const minutes = words.take(MINUTES_FROM_NOW);
  return minutes === undefined ? undefined : toCount(minutes[0]);
}

function readFromNow(words: Words, { nowMs, useUtc }: Clock): Said<DayTime> {
  const minutes = readMinutesFromNow(words);
  if (minutes === undefined) return undefined;
  if (minutes === 0 || words.readRest() !== "") return "impossible";
  return toDayTime(nowMs + minutes * MINUTE_MS, useUtc);
}

/** What a text says about the day and the time. Nothing when some of it is not understood. */
function readDayAndTime(words: Words, today: string): Partial<DayTime> | undefined {
  const dateKey = readDay(words, today);
  const partName = words.take(PART_OF_DAY)?.[0] ?? "";
  const minutes = readTime(words, PARTS_OF_DAY[partName]);
  if (dateKey === "impossible" || minutes === "impossible") return undefined;
  if (words.readRest() !== "") return undefined;
  if (dateKey === undefined && minutes === undefined) return undefined;
  const day = dateKey === undefined ? {} : { dateKey };
  const time = minutes === undefined ? {} : { minutes };
  return { ...day, ...time };
}

/** Reads a field that holds nothing but a time: `9`, `9:15`, `0915` or `3pm`. */
export function readTypedClock(text: string): number | undefined {
  const match = /^\s*(\d{1,2})(?:[:.]?(\d{2}))?\s*(am|pm)?\s*$/.exec(text.toLowerCase());
  const time = match === null ? undefined : readClock(match.slice(1));
  return time === "impossible" ? undefined : time;
}

function mergeMoment(base: DayTime, said: Partial<DayTime>): DayTime {
  const keepSecond =
    base.isSecondTime === true &&
    said.minutes === undefined &&
    (said.dateKey === undefined || said.dateKey === base.dateKey);
  return {
    dateKey: said.dateKey ?? base.dateKey,
    minutes: said.minutes ?? base.minutes,
    ...(keepSecond ? { isSecondTime: true } : {}),
  };
}

/**
 * Reads a line that is only about when, such as `friday 3` or `day after tomorrow at 9`. A word it
 * does not know, or a day that cannot be, means no answer. What is not said comes from `base`, and
 * a time that is over today means tomorrow.
 */
export function readTypedMoment(text: string, clock: Clock, base: DayTime): DayTime | undefined {
  const words = splitWords(text);
  const fromNow = readFromNow(words, clock);
  if (fromNow !== undefined) return fromNow === "impossible" ? undefined : fromNow;
  const now = toDayTime(clock.nowMs, clock.useUtc);
  const said = readDayAndTime(words, now.dateKey);
  if (said === undefined) return undefined;
  const moment = mergeMoment(base, said);
  const isOverToday = moment.dateKey === now.dateKey && isPast(moment, clock);
  if (isOverToday && said.dateKey === undefined) {
    return toShownTime(addMinutes(moment, MINUTES_PER_DAY), clock);
  }
  if (isOverToday && said.minutes === undefined) {
    const laterToday = toShownTime(findNextHalfHour(now), clock);
    if (laterToday.dateKey === now.dateKey) return laterToday;
  }
  return toShownTime(moment, clock);
}
