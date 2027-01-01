// @effect-diagnostics globalDate:off
import { DAY_MS } from "../../../../store/queryRows.ts";
import { MAX_TIME_WORDS, readTimeWords, type TimeRange } from "../../../search/searchTimeWords.ts";
import { MAX_DATE_WORDS, readSpokenDate } from "./spokenDate.ts";

const UNIT_MS: Readonly<Record<string, number>> = {
  m: 60_000,
  h: 3_600_000,
  d: DAY_MS,
  w: 7 * DAY_MS,
};
const TIME_AGO = /^(\d{1,3})([mhdw])$/;
const DAY = /^(?:(\d{4})-)?(\d{1,2})-(\d{1,2})$/;
const MOMENT = /^\d{4}-\d{2}-\d{2}t\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:z|[+-]\d{2}:\d{2})?$/;
/** How many years back and ahead a day without one can be, for the 29th of February as well. */
const YEARS_AWAY = 6;
const PART_OF_DAY = /^this (morning|afternoon|evening)$/;
const PART_HOURS: Readonly<Record<string, readonly [number, number]>> = {
  morning: [0, 12],
  afternoon: [12, 18],
  evening: [18, 24],
};
/** What can stand behind a time, but not the dots of an unfinished `12-20..`. */
const END_OF_SENTENCE = /(?:[\s?!,]|(?<!\.)\.)+$/;
const WEEKDAYS = "sunday monday tuesday wednesday thursday friday saturday".split(" ");

/** As of when a time is read, and whether a day that is over or still to come cannot be meant. */
export interface TimeClock {
  readonly nowMs: number;
  readonly isOnlyComing: boolean;
  readonly isOnlyPast?: boolean;
}

function startOfDate(year: number, month: number, day: number): number | undefined {
  const date = new Date(year, month - 1, day);
  return date.getMonth() === month - 1 ? date.getTime() : undefined;
}

function readNumericDate(text: string) {
  const [, year, month, day] = DAY.exec(text) ?? [];
  if (month === undefined || day === undefined) return undefined;
  return { year, month: Number(month), day: Number(day), weekday: undefined };
}

/**
 * Reads a day like `2026-12-20`, or like `12-20` or `20 Dec` for the one that is nearest. A weekday
 * tells which year is meant, as answers leave the year out when it is this one.
 */
function readDay(text: string, clock: TimeClock): TimeRange | undefined {
  const { nowMs, isOnlyComing, isOnlyPast = false } = clock;
  const date = readNumericDate(text) ?? readSpokenDate(text);
  if (date === undefined) return undefined;
  const thisYear = new Date(nowMs).getFullYear();
  const years =
    date.year === undefined
      ? Array.from({ length: 2 * YEARS_AWAY + 1 }, (_, index) => thisYear - YEARS_AWAY + index)
      : [Number(date.year)];
  const days = years
    .flatMap((year) => startOfDate(year, date.month, date.day) ?? [])
    .map((fromMs) => ({ fromMs, toMs: new Date(fromMs).setHours(24, 0, 0, 0) }))
    .toSorted((a, b) => Math.abs(a.fromMs - nowMs) - Math.abs(b.fromMs - nowMs));
  const possible = days.filter(
    ({ fromMs, toMs }) => (!isOnlyComing || toMs > nowMs) && (!isOnlyPast || fromMs <= nowMs),
  );
  const onWeekday = possible.find(
    ({ fromMs }) =>
      new Date(fromMs).getDay() === date.weekday &&
      Math.abs(new Date(fromMs).getFullYear() - thisYear) <= 2,
  );
  return onWeekday ?? possible[0] ?? days[0];
}

function expandWeekdays(text: string): string {
  return text
    .split(" ")
    .map((word) => WEEKDAYS.find((day) => word.length === 3 && day.startsWith(word)) ?? word)
    .join(" ");
}

/** Reads how long ago, such as `2h`, or a moment such as `2026-12-20T14:00`. */
function readMoment(text: string, clock: TimeClock): TimeRange | undefined {
  const { nowMs } = clock;
  const [, amount, unit = ""] = TIME_AGO.exec(text) ?? [];
  if (amount !== undefined) {
    return { fromMs: nowMs - Number(amount) * (UNIT_MS[unit] ?? 0), toMs: nowMs };
  }
  const isMoment = MOMENT.test(text) && readDay(text.slice(0, 10), clock) !== undefined;
  const momentMs = isMoment ? Date.parse(text.toUpperCase()) : NaN;
  if (Number.isNaN(momentMs)) return undefined;
  return { fromMs: momentMs, toMs: momentMs + (UNIT_MS["m"] ?? 0) };
}

/** Reads a part of today, such as `this morning`. */
function readPartOfDay(text: string, nowMs: number): TimeRange | undefined {
  const hours = PART_HOURS[PART_OF_DAY.exec(text)?.[1] ?? ""];
  if (hours === undefined) return undefined;
  const [fromMs = 0, toMs = 0] = hours.map((hour) => new Date(nowMs).setHours(hour, 0, 0, 0));
  return { fromMs, toMs };
}

/** Reads one time. A day that is just over is not taken for the one a year later. */
function readOneTime(text: string, clock: TimeClock): ReadonlyArray<TimeRange> {
  const { nowMs, isOnlyComing } = clock;
  const nearest = { ...clock, isOnlyComing: false };
  const range = readMoment(text, clock) ?? readDay(text, nearest) ?? readPartOfDay(text, nowMs);
  if (range !== undefined) return [range];
  const ranges = readTimeWords(expandWeekdays(text), { nowMs, useUtc: false }) ?? [];
  const coming = ranges.filter(({ toMs }) => toMs > nowMs);
  return isOnlyComing && coming.length > 0 ? coming : ranges;
}

function readToday(nowMs: number): TimeRange {
  const today = new Date(nowMs);
  return { fromMs: today.setHours(0, 0, 0, 0), toMs: today.setHours(24, 0, 0, 0) };
}

/**
 * Reads a time such as `today`, `last week`, `mon`, `2h`, `12-20`, `20 Dec` or `12-20..12-24`. Of a
 * day that can be the last or the next one it gives both.
 */
export function readTimes(text: string, clock: TimeClock): ReadonlyArray<TimeRange> {
  const [first = "", last, ...rest] = text
    .toLowerCase()
    .replace(END_OF_SENTENCE, "")
    .trim()
    .split(/\s*\.\.\s*/);
  if (last === undefined) return readOneTime(first, clock);
  if (rest.length > 0) return [];
  const anyTime = { nowMs: clock.nowMs, isOnlyComing: false };
  const ranges = readOneTime(first, { ...clock, isOnlyComing: false }).flatMap(({ fromMs }) => {
    const afterStart = { nowMs: fromMs, isOnlyComing: true };
    const ends = [readDay(last, afterStart), ...readOneTime(last, anyTime)];
    const end = ends.find((one) => one !== undefined && one.toMs > fromMs);
    return end === undefined ? [] : [{ fromMs, toMs: end.toMs }];
  });
  const { fromMs: todayMs, toMs: todayEndMs } = readToday(clock.nowMs);
  const isComing = ({ fromMs, toMs }: TimeRange) =>
    toMs > todayEndMs || (fromMs >= todayMs && toMs > clock.nowMs);
  const coming = ranges.find(isComing) ?? ranges.at(-1);
  const range = clock.isOnlyComing ? coming : ranges[0];
  return range === undefined ? [] : [range];
}

/**
 * Finds the time that some of the words of a question name, and the words without it. What is
 * `since` a time that has come goes on until the end of today.
 */
export function takeTime(
  words: ReadonlyArray<string>,
  clock: TimeClock,
): { readonly words: ReadonlyArray<string>; readonly times: ReadonlyArray<TimeRange> } {
  for (let length = Math.max(MAX_TIME_WORDS, MAX_DATE_WORDS); length > 0; length -= 1) {
    for (let start = 0; start + length <= words.length; start += 1) {
      const before = words[start - 1]?.toLowerCase();
      const isOnlyPast = before === "since";
      const times = readTimes(words.slice(start, start + length).join(" "), {
        ...clock,
        isOnlyPast,
      });
      if (times.length === 0) continue;
      if (!isOnlyPast) {
        const isOnDay = start === 1 && before === "on";
        return { words: isOnDay ? words.slice(length + 1) : words.toSpliced(start, length), times };
      }
      const { toMs } = readToday(clock.nowMs);
      const begun = times.filter(({ fromMs }) => fromMs < toMs).slice(0, 1);
      return {
        words: words.toSpliced(start - 1, length + 1),
        times: begun.length === 0 ? times : begun.map(({ fromMs }) => ({ fromMs, toMs })),
      };
    }
  }
  return { words, times: [] };
}
