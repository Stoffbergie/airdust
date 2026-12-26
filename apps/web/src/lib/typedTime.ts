// @effect-diagnostics globalDate:off
import { addDays, parseDateKey, toDateKey } from "./calendarDates.ts";
import { addMinutes, type DayTime, findNextHalfHour, MINUTES_PER_DAY } from "./dayTime.ts";

const MORNING = 9 * 60;
const AFTERNOON = 14 * 60;
const EVENING = 18 * 60;
const TONIGHT = 19 * 60;
const NOON = 12 * 60;

const MONTH_NAMES =
  "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const WEEKDAY_NAMES =
  "(mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs?(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)";
const MONTH_KEYS = "jan feb mar apr may jun jul aug sep oct nov dec".split(" ");
const WEEKDAY_KEYS = "sun mon tue wed thu fri sat".split(" ");
const CLOCK = "(\\d{1,2})(?:[:.](\\d{2}))? ?(am|pm)?";

/** What the words about time say. Only what is said is filled in. */
interface Reading {
  readonly dateKey?: string | undefined;
  readonly startMinutes?: number | undefined;
}

type Groups = ReadonlyArray<string | undefined>;

interface Rule {
  readonly pattern: RegExp;
  /** Gives nothing when the words match but make no time, such as `31 feb`. */
  readonly read: (groups: Groups, now: DayTime) => Reading | undefined;
}

function findDateInMonth(year: number, monthIndex: number, day: number): string | undefined {
  const dateKey = toDateKey(Date.UTC(year, monthIndex, day), true);
  return parseDateKey(dateKey).day === day ? dateKey : undefined;
}

function firstFrom(
  today: string,
  candidates: ReadonlyArray<string | undefined>,
): Reading | undefined {
  const dateKey = candidates.find((candidate) => candidate !== undefined && candidate >= today);
  return dateKey === undefined ? undefined : { dateKey };
}

function readDateInYear(dayText = "", monthText = "", today: string): Reading | undefined {
  const { year } = parseDateKey(today);
  const monthIndex = MONTH_KEYS.indexOf(monthText.slice(0, 3).toLowerCase());
  const comingYears = [year, year + 1, year + 2, year + 3, year + 4];
  return firstFrom(
    today,
    comingYears.map((candidate) => findDateInMonth(candidate, monthIndex, Number(dayText))),
  );
}

function readDayOfMonth(dayText = "", today: string): Reading | undefined {
  const { year, monthIndex } = parseDateKey(today);
  return firstFrom(
    today,
    [0, 1, 2].map((months) => findDateInMonth(year, monthIndex + months, Number(dayText))),
  );
}

/** `friday` is the first one after today, `next friday` the one in the week after this one. */
function readWeekday(nextText: string | undefined, name = "", today: string): Reading {
  const { weekday } = parseDateKey(today);
  const wanted = WEEKDAY_KEYS.indexOf(name.slice(0, 3).toLowerCase());
  const daysAhead = (wanted - weekday + 7) % 7 || 7;
  const daysLeftInWeek = (7 - weekday) % 7;
  const isThisWeek = daysAhead <= daysLeftInWeek;
  return {
    dateKey: addDays(today, nextText !== undefined && isThisWeek ? daysAhead + 7 : daysAhead),
  };
}

function toCount(text = ""): number {
  return /^half/i.test(text) ? 0.5 : Number(text) || 1;
}

function toLength(countText: string | undefined, unit = ""): number {
  return Math.round(toCount(countText) * (/^h/i.test(unit) ? 60 : 1));
}

function readFromNow(countText: string | undefined, unit: string | undefined, now: DayTime) {
  const { dateKey, minutes } = addMinutes(now, toLength(countText, unit));
  return { dateKey, startMinutes: minutes };
}

function toHour(hourText: string, meridiem: string | undefined): number {
  const hour = Number(hourText);
  if (/^p/i.test(meridiem ?? "")) return hour < 12 ? hour + 12 : hour;
  if (/^a/i.test(meridiem ?? "")) return hour === 12 ? 0 : hour;
  const isLikelyAfternoon = hour > 0 && hour < 8 && !hourText.startsWith("0");
  return isLikelyAfternoon ? hour + 12 : hour;
}

/** Reads a time on the clock. From 1 to 7 without `am` or a leading zero is the afternoon. */
function readClock(hourText = "", minuteText = "0", meridiem?: string): number | undefined {
  const minutes = Number(minuteText);
  const hour = toHour(hourText, meridiem);
  return hour > 23 || minutes > 59 ? undefined : hour * 60 + minutes;
}

function readStart([hour, minute, meridiem]: Groups): Reading | undefined {
  const startMinutes = readClock(hour, minute, meridiem);
  return startMinutes === undefined ? undefined : { startMinutes };
}

const DAY_RULES: ReadonlyArray<Rule> = [
  {
    pattern: new RegExp(
      `\\b(?:on )?(?:the )?(\\d{1,2})(?:st|nd|rd|th)?(?: of)? ${MONTH_NAMES}\\b`,
      "i",
    ),
    read: ([day, month], now) => readDateInYear(day, month, now.dateKey),
  },
  {
    pattern: new RegExp(`\\b(?:on )?${MONTH_NAMES} (\\d{1,2})(?:st|nd|rd|th)?\\b(?![:.]\\d)`, "i"),
    read: ([month, day], now) => readDateInYear(day, month, now.dateKey),
  },
  {
    pattern: /\b(?:on )?the (\d{1,2})(?:st|nd|rd|th)\b/i,
    read: ([day], now) => readDayOfMonth(day, now.dateKey),
  },
  {
    pattern: /\bin (\d{1,3}|an?|half an) ?(min(?:ute)?s?|h(?:ou)?rs?|h)\b/i,
    read: ([count, unit], now) => readFromNow(count, unit, now),
  },
  {
    pattern: /\bin (\d{1,3}|an?) (day|week)s?\b/i,
    read: ([count, unit], now) => ({
      dateKey: addDays(now.dateKey, toCount(count) * (/^w/i.test(unit ?? "") ? 7 : 1)),
    }),
  },
  {
    pattern: /\bnext week\b/i,
    read: (_, now) => ({
      dateKey: addDays(now.dateKey, (8 - parseDateKey(now.dateKey).weekday) % 7 || 7),
    }),
  },
  {
    pattern: /\btonight\b/i,
    read: (_, now) => ({ dateKey: now.dateKey, startMinutes: TONIGHT }),
  },
  { pattern: /\btoday\b/i, read: (_, now) => ({ dateKey: now.dateKey }) },
  { pattern: /\btomorrow\b/i, read: (_, now) => ({ dateKey: addDays(now.dateKey, 1) }) },
  {
    pattern: new RegExp(`\\b(?:on )?(next )?${WEEKDAY_NAMES}\\b`, "i"),
    read: ([next, name], now) => readWeekday(next, name, now.dateKey),
  },
];

const PART_OF_DAY_RULES: ReadonlyArray<Rule> = [
  { pattern: /\bmorning\b/i, read: () => ({ startMinutes: MORNING }) },
  { pattern: /\bafternoon\b/i, read: () => ({ startMinutes: AFTERNOON }) },
  { pattern: /\bevening\b/i, read: () => ({ startMinutes: EVENING }) },
];

const CLOCK_RULES: ReadonlyArray<Rule> = [
  { pattern: new RegExp(`(?:\\bat |@ ?)${CLOCK}\\b`, "i"), read: readStart },
  { pattern: /\b(\d{1,2})(?:[:.](\d{2}))? ?(am|pm)\b/i, read: readStart },
  { pattern: /\b(\d{1,2}):(\d{2})\b/, read: readStart },
  { pattern: /\b(?:at )?noon\b/i, read: () => ({ startMinutes: NOON }) },
];

interface Scan {
  /** The text with what is understood blanked out, so no word counts twice. */
  readonly rest: string;
  readonly found: Reading;
}

function applyFirst(scan: Scan, rules: ReadonlyArray<Rule>, now: DayTime): Scan {
  for (const { pattern, read } of rules) {
    const match = pattern.exec(scan.rest);
    const reading = match === null ? undefined : read(match.slice(1), now);
    if (match === null || reading === undefined) continue;
    const end = match.index + match[0].length;
    return {
      rest: scan.rest.slice(0, match.index) + " ".repeat(match[0].length) + scan.rest.slice(end),
      found: { ...scan.found, ...reading },
    };
  }
  return scan;
}

function scanText(text: string, now: DayTime): Scan {
  const withDay = applyFirst({ rest: text, found: {} }, DAY_RULES, now);
  const hasDay = withDay.found.dateKey !== undefined;
  const withPart = hasDay ? applyFirst(withDay, PART_OF_DAY_RULES, now) : withDay;
  return applyFirst(withPart, CLOCK_RULES, now);
}

/** Reads a field that holds nothing but a time: `9`, `9:15`, `0915` or `3pm`. */
export function readTypedClock(text: string): number | undefined {
  const match = /^\s*(\d{1,2})(?:[:.]?(\d{2}))?\s*(am|pm)?\s*$/i.exec(text);
  return match === null ? undefined : readClock(match[1], match[2], match[3]);
}

/**
 * Reads a line that is only about when. A number left over is the time, so `friday 3` works. What
 * is not said comes from `base`, and a time that is over today means tomorrow.
 */
export function readTypedMoment(text: string, now: DayTime, base: DayTime): DayTime | undefined {
  const { rest, found } = scanText(text, now);
  const typedMinutes = found.startMinutes ?? readTypedClock(rest);
  if (found.dateKey === undefined && typedMinutes === undefined) return undefined;
  const moment = {
    dateKey: found.dateKey ?? base.dateKey,
    minutes: typedMinutes ?? base.minutes,
  };
  const isOver = moment.dateKey === now.dateKey && moment.minutes <= now.minutes;
  if (!isOver) return moment;
  if (found.dateKey === undefined) return addMinutes(moment, MINUTES_PER_DAY);
  return typedMinutes === undefined ? findNextHalfHour(now) : moment;
}
