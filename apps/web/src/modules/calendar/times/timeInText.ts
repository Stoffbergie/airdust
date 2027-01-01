// @effect-diagnostics globalDate:off
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const MONTH =
  "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const NOT_A_CLOCK = String.raw`(?![:.]\d| ?[ap]m\b)`;
const CLOCK = String.raw`(\d{1,2})(?:[:.](\d{2}))?(?![:.]\d) ?(am|pm)?`;
const DAY_MS = 86_400_000;
const NOON = 12 * 60;
const DAY_MINUTES = 24 * 60;

/** A part of the text, from one position up to another. */
export interface TextRange {
  readonly from: number;
  readonly to: number;
}

/** What a typed line such as `Lunch tomorrow at 1` says about when something is. */
export interface TimeInText {
  readonly dateKey?: string | undefined;
  readonly startMinute?: number | undefined;
  readonly endMinute?: number | undefined;
  readonly lengthMinutes?: number | undefined;
  /** The words that said so, in the order they were read. */
  readonly ranges: ReadonlyArray<TextRange>;
}

type Found = Omit<TimeInText, "ranges">;
type Rule = readonly [pattern: RegExp, read: (match: RegExpExecArray) => Found | undefined];

function toDayNumber(dateKey: string): number {
  return Math.round(Date.parse(`${dateKey}T00:00:00Z`) / DAY_MS);
}

function fromDayNumber(dayNumber: number): { readonly dateKey: string } {
  return { dateKey: new Date(dayNumber * DAY_MS).toISOString().slice(0, 10) };
}

/** The next time this day of the month comes round. Nothing for a day that does not exist. */
function findDate(todayKey: string, monthIndex: number, day: number): Found | undefined {
  const thisYear = Number(todayKey.slice(0, 4));
  for (let offset = 0; offset <= 8; offset += 1) {
    const date = new Date(Date.UTC(thisYear + offset, monthIndex, day));
    const dateKey = date.toISOString().slice(0, 10);
    if (date.getUTCDate() === day && dateKey >= todayKey) return { dateKey };
  }
  return undefined;
}

function findDayOfMonth(todayKey: string, day: number): Found | undefined {
  const thisYear = Number(todayKey.slice(0, 4));
  const monthIndex = Number(todayKey.slice(5, 7)) - 1;
  const start = day < Number(todayKey.slice(8, 10)) ? 1 : 0;
  for (let offset = start; offset < start + 12; offset += 1) {
    const date = new Date(Date.UTC(thisYear, monthIndex + offset, day));
    const dateKey = date.toISOString().slice(0, 10);
    if (date.getUTCDate() === day && dateKey >= todayKey) return { dateKey };
  }
  return undefined;
}

/**
 * The next such weekday. With "next", one that is still in this week moves on to the week after,
 * and with "this" it can be today.
 */
function findWeekday(todayKey: string, name: string, which = ""): Found {
  const today = toDayNumber(todayKey);
  const weekdayNow = new Date(today * DAY_MS).getUTCDay();
  const wanted = WEEKDAYS.indexOf(name.slice(0, 3).toLowerCase());
  const isNext = /next/i.test(which);
  const daysUntil = (wanted - weekdayNow + 7) % 7;
  const days = daysUntil === 0 && !/this/i.test(which) ? 7 : daysUntil;
  const daysLeftInWeek = (7 - weekdayNow) % 7;
  return fromDayNumber(today + days + (isNext && days <= daysLeftInWeek ? 7 : 0));
}

function findNamedDay(todayKey: string, name: string): Found {
  const today = toDayNumber(todayKey);
  if (/tomorrow/i.test(name)) return fromDayNumber(today + 1);
  return { dateKey: todayKey, ...(/tonight/i.test(name) ? { startMinute: 19 * 60 } : {}) };
}

function readMonth(name = ""): number {
  return MONTHS.indexOf(name.slice(0, 3).toLowerCase());
}

function listDayRules(todayKey: string): ReadonlyArray<Rule> {
  const today = toDayNumber(todayKey);
  return [
    [
      new RegExp(
        String.raw`(?<![\d:.])\b(?:on )?(?:the )?(\d{1,2})(?:st|nd|rd|th)?(?: of)? ${MONTH}\b`,
        "i",
      ),
      ([, day, month]) => findDate(todayKey, readMonth(month), Number(day)),
    ],
    [
      new RegExp(String.raw`\b(?:on )?${MONTH} (\d{1,2})(?:st|nd|rd|th)?\b${NOT_A_CLOCK}`, "i"),
      ([, month, day]) => findDate(todayKey, readMonth(month), Number(day)),
    ],
    [
      /\b(?:on )?the (\d{1,2})(?:st|nd|rd|th)\b/i,
      ([, day]) => findDayOfMonth(todayKey, Number(day)),
    ],
    [
      /\bin (\d{1,3}|an?) (day|week)s?\b/i,
      ([, count = "", unit]) => {
        const steps = /^\d+$/.test(count) ? Number(count) : 1;
        return fromDayNumber(today + steps * (/week/i.test(unit ?? "") ? 7 : 1));
      },
    ],
    [/\bnext week\b/i, () => findWeekday(todayKey, "monday")],
    [/\b(today|tonight|tomorrow)\b/i, ([, name = ""]) => findNamedDay(todayKey, name)],
    [
      /\b(?:on )?(next |this )?(mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs?(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\b/i,
      ([, which, name = ""]) => findWeekday(todayKey, name, which),
    ],
  ];
}

const DAY_PART_STARTS: Record<string, number> = {
  morning: 9 * 60,
  afternoon: 14 * 60,
  evening: 18 * 60,
};
const readDayPart = ([, part = ""]: RegExpExecArray): Found => ({
  startMinute: DAY_PART_STARTS[part.toLowerCase()],
});
const DAY_PART_RULES: ReadonlyArray<Rule> = [
  [/\b(?:(?:in the|this) )?(morning|afternoon|evening)\b/i, readDayPart],
];
const EXPLICIT_DAY_PART_RULES: ReadonlyArray<Rule> = [
  [/\b(?:in the|this) (morning|afternoon|evening)\b/i, readDayPart],
];

function to24Hour(hour: number, hourText: string | undefined, half: string): number {
  if (/pm/i.test(half)) return hour < 12 ? hour + 12 : hour;
  if (/am/i.test(half)) return hour === 12 ? 0 : hour;
  const isAfternoon = hour > 0 && hour < 8 && !hourText?.startsWith("0");
  return isAfternoon ? hour + 12 : hour;
}

/** Reads a clock time. Without am or pm, 1 to 7 are in the afternoon. */
function readClock(
  hourText: string | undefined,
  minuteText: string | undefined,
  half = "",
): number | undefined {
  const [typedHour, minute] = [Number(hourText), Number(minuteText ?? 0)];
  if (typedHour > 23 || minute > 59) return undefined;
  if (half !== "" && (typedHour < 1 || typedHour > 12)) return undefined;
  return to24Hour(typedHour, hourText, half) * 60 + minute;
}

function isBareEveningSpan(
  startHour: string | undefined,
  endHour: string | undefined,
  startHalf: string | undefined,
  endHalf: string | undefined,
): boolean {
  if (startHalf !== undefined || endHalf !== undefined) return false;
  if (startHour?.startsWith("0") || endHour?.startsWith("0")) return false;
  const [startNum, endNum] = [Number(startHour), Number(endHour)];
  return startNum > 0 && startNum < 8 && endNum >= 8 && endNum <= 12;
}

function resolveStartHalf(
  startHour: string | undefined,
  startHalf: string | undefined,
  endHour: string | undefined,
  endHalf: string | undefined,
): string {
  if (startHalf !== undefined) return startHalf;
  const startNum = Number(startHour);
  if (startNum < 1 || startNum > 12 || startHour?.startsWith("0")) return "";
  return startNum <= Number(endHour) || startNum === 12 ? (endHalf ?? "") : "";
}

function resolveEndHalf(match: RegExpExecArray): string {
  const [, startHour, startText, startHalf, endHour, endText, endHalf] = match;
  if (endHalf !== undefined) return endHalf;
  if (startHalf === undefined || endHour?.startsWith("0")) return "";
  const [startNum, endNum] = [Number(startHour), Number(endHour)];
  if (endNum < 1 || endNum > 12) return "";
  const start12 = (startNum % 12) * 60 + Number(startText ?? 0);
  const end12 = (endNum % 12) * 60 + Number(endText ?? 0);
  const flip = /pm/i.test(startHalf) ? "am" : "pm";
  return end12 > start12 ? startHalf : flip;
}

/**
 * Reads two clock times. "9 to 11 pm" and "11 to 1 pm" say am or pm for the start only once, and
 * "22:00 to 02:00" ends on the next day.
 */
function readSpan(match: RegExpExecArray): Found | undefined {
  const [, startHour, startText, startHalf, endHour, endText, endHalf] = match;
  const startMinute = readClock(
    startHour,
    startText,
    resolveStartHalf(startHour, startHalf, endHour, endHalf),
  );
  const rawEnd = readClock(endHour, endText, resolveEndHalf(match));
  if (startMinute === undefined || rawEnd === undefined) return undefined;
  const endMinute = isBareEveningSpan(startHour, endHour, startHalf, endHalf)
    ? rawEnd + NOON
    : rawEnd;
  if (endMinute > startMinute) return { startMinute, endMinute };
  const isOvernight = startMinute >= NOON && endMinute + DAY_MINUTES - startMinute <= NOON;
  return isOvernight ? { startMinute, endMinute: endMinute + DAY_MINUTES } : undefined;
}

function readStart([, hour, minute, half]: RegExpExecArray): Found | undefined {
  const startMinute = readClock(hour, minute, half);
  return startMinute === undefined ? undefined : { startMinute };
}

const TIME_RULES: ReadonlyArray<Rule> = [
  [new RegExp(String.raw`\b(?:from|at) ${CLOCK} {0,3}(?:to|until|-|–) ?${CLOCK}\b`, "i"), readSpan],
  [
    /\b(\d{1,2})(?:[:.](\d{2}))? ?(am|pm)? {0,3}(?:to|-|–) ?(\d{1,2})(?:[:.](\d{2}))? ?(am|pm)\b/i,
    readSpan,
  ],
  [
    /\b(\d{1,2})(?:[:.](\d{2}))? ?(am|pm) {0,3}(?:to|-|–) ?(\d{1,2})(?:[:.](\d{2}))? ?(am|pm)?\b/i,
    readSpan,
  ],
  [/\b(\d{1,2}):(\d{2})()? {0,3}(?:to|-|–) ?(\d{1,2}):(\d{2})()?\b/, readSpan],
  [new RegExp(String.raw`(?:\bat |@ ?)${CLOCK}\b`, "i"), readStart],
  [/\b(\d{1,2})(?:[:.](\d{2}))? ?(am|pm)\b/i, readStart],
  [/\b(\d{1,2}):(\d{2})\b/, readStart],
  [/\b(?:at )?noon\b/i, () => ({ startMinute: NOON })],
];
const LENGTH_RULES: ReadonlyArray<Rule> = [
  [
    /\bfor (\d{1,3}|half an|an?) ?(min(?:ute)?s?|h(?:ou)?rs?|h)\b/i,
    ([, count = "", unit = ""]) => {
      if (/half/i.test(count)) return { lengthMinutes: 30 };
      const amount = /^\d+$/.test(count) ? Number(count) : 1;
      return { lengthMinutes: amount * (/^h/i.test(unit) ? 60 : 1) };
    },
  ],
];

/** Takes the first rule that fits, and blanks its words so that no other rule reads them again. */
function applyRules(
  state: { text: string; readonly ranges: Array<TextRange> },
  rules: ReadonlyArray<Rule>,
): Found {
  for (const [pattern, read] of rules) {
    const match = pattern.exec(state.text);
    const found = match === null ? undefined : read(match);
    if (match === null || found === undefined) continue;
    const [from, to] = [match.index, match.index + match[0].length];
    state.ranges.push({ from, to });
    state.text = state.text.slice(0, from) + " ".repeat(to - from) + state.text.slice(to);
    return found;
  }
  return {};
}

function shiftClock(time: Found, delta: number): Found {
  if (time.startMinute === undefined) return time;
  const endMinute = time.endMinute === undefined ? undefined : time.endMinute + delta;
  return { ...time, startMinute: time.startMinute + delta, endMinute };
}

function isExplicitClock(slice: string): boolean {
  return (
    /[ap]m\b/i.test(slice) ||
    /(?<![:.])\b0\d/.test(slice) ||
    /(?<![:.])\b(?:1[3-9]|2[0-3])\b/.test(slice) ||
    /(?<![:.])\b\d{2}:\d{2}\b/.test(slice)
  );
}

function fitDayPartClock(
  text: string,
  dayPartStart: number | undefined,
  time: Found,
  range: TextRange | undefined,
): Found {
  if (dayPartStart === undefined || time.startMinute === undefined || range === undefined) {
    return time;
  }
  if (isExplicitClock(text.slice(range.from, range.to))) return time;
  if (dayPartStart >= NOON && time.startMinute >= 8 * 60 && time.startMinute < NOON) {
    return shiftClock(time, NOON);
  }
  if (dayPartStart < NOON && time.startMinute >= 13 * 60 && time.startMinute < 20 * 60) {
    return shiftClock(time, -NOON);
  }
  return time;
}

/** Reads when something is from a typed line, such as `tomorrow at 1` or `8 dec 10:00 to 11:00`. */
export function readTimeInText(text: string, todayKey: string): TimeInText {
  const state = { text, ranges: [] as Array<TextRange> };
  const day = applyRules(state, listDayRules(todayKey));
  const dayPartIndex = state.ranges.length;
  const dayPart = applyRules(
    state,
    day.dateKey === undefined ? EXPLICIT_DAY_PART_RULES : DAY_PART_RULES,
  );
  const beforeTime = state.ranges.length;
  const rawTime = applyRules(state, TIME_RULES);
  const timeRange = state.ranges[beforeTime];
  const time = fitDayPartClock(text, dayPart.startMinute ?? day.startMinute, rawTime, timeRange);
  const isContradicted =
    dayPart.startMinute !== undefined &&
    time.startMinute !== undefined &&
    timeRange !== undefined &&
    isExplicitClock(text.slice(timeRange.from, timeRange.to)) &&
    dayPart.startMinute < NOON !== time.startMinute < NOON;
  if (isContradicted) state.ranges.splice(dayPartIndex, 1);
  const length = applyRules(state, LENGTH_RULES);
  return { ...day, ...dayPart, ...time, ...length, ranges: state.ranges };
}

/** Reads a time typed on its own, such as `9`, `14:30` or `2 pm`, in minutes since midnight. */
export function readTypedClock(text: string): number | undefined {
  const match = new RegExp(`^${CLOCK}$`, "i").exec(text.trim());
  return match === null ? undefined : readClock(match[1], match[2], match[3]);
}
