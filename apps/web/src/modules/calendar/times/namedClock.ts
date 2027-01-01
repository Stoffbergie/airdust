import { readTimeInText, type TextRange } from "./timeInText.ts";
import { namesZone, readNamedZone, readWallTime } from "./zoneClock.ts";

export const IN_BRACKETS = /\([^()]*$/;
export const MAY_SAY_WHEN = /\d|\bnoon\b/i;
const MONTH =
  "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const NOT_BEHIND_MONTH = `(?<!\\b${MONTH}\\.? )`;
const TWELVE_NOON = new RegExp(`${NOT_BEHIND_MONTH}\\b12 noon\\b`, "gi");
const LATE_IN_DAY = /\b(?:afternoon|evening|night|tonight)\b/i;
const LATE_BEHIND_ZONE =
  /^\)? ?(?:(?:in the|this|tomorrow|at) (?:afternoon|evening|night)\b|tonight\b|(?:afternoon|evening|night) ?$)/i;
/** What may stand before the second time in `9am (so 14:00 UTC)`. */
const SAME_TIME_BEFORE = /^\([ =~≈]*(?:(?:or|so|is|at|that's|that is) ?)*$/i;
const TIME_IN_BRACKETS = /\([^()]*\d[^()]*\)?/g;
/** A clock written with its distance from UTC, such as `09:00+02:00`. */
const OFFSET = /(?::\d{2}|[ap]m) ?\+ ?\d/i;
const HALF_WITH_DOTS = /\b([ap])\.m\b\.?/gi;
/** What stands right behind the hour in `9 SA time`, `9:30 a.m. CET` or `9:00 (UTC)`. */
const BEHIND_CLOCK =
  /(?<=\d|\d ?[ap]m|\bnoon|day|\btomorrow|\btonight|\d ?min(?:ute)?s?|\b(?:\d+ ?|an? |half an )h(?:(?:ou)?rs?)?)[ ,]{0,4}\(?(?:in )?(?=[a-z])(?![ap]m\b)/gi;
/** A date with its year, as in `March 8, 2026`. */
const DATE_WITH_YEAR = new RegExp(
  `(\\b${MONTH}\\.? \\d{1,2}(?:st|nd|rd|th)?),? (?:19|20)\\d{2}\\b`,
  "gi",
);
const BARE_HOUR = new RegExp(`(?<![:.\\d])${NOT_BEHIND_MONTH}\\d{1,2}$`, "i");
const SPAN_BEFORE = /\d ?(?:to|till|until|-|–|—) ?$/i;
const SPAN_BEHIND = /^ ?(?:to|till|until|-|–|—) ?\d/i;

export const slice = (text: string, range: TextRange) => text.slice(range.from, range.to);
export const blank = (text: string, { from, to }: TextRange) =>
  text.slice(0, from) + " ".repeat(to - from) + text.slice(to);

/** Writes `p.m.` as `pm` and `12 noon` as `12:00pm`, with the text kept as long as it was. */
function writePlainly(text: string): string {
  return text
    .replace(HALF_WITH_DOTS, (words, half: string) => `${half}m`.padEnd(words.length))
    .replace(TWELVE_NOON, "12:00pm");
}

/** Finds the first zone behind a time, with its words blanked. `9 SA time` becomes `9:00`. */
export function findFirstZone(text: string) {
  for (const { index, 0: gap } of text.matchAll(BEHIND_CLOCK)) {
    const start = index + gap.length;
    const zone = readNamedZone(text.slice(start));
    if (zone === undefined) continue;
    const end = start + zone.length;
    const to = gap.includes("(") && text[end] === ")" ? end + 1 : end;
    const before = text.slice(0, index);
    const isLate = LATE_IN_DAY.test(before) || LATE_BEHIND_ZONE.test(text.slice(end));
    const hour = Number(/\d*$/.exec(before)?.[0]);
    const hourEnd = isLate && hour > 0 && hour <= 12 ? "pm" : ":00";
    const minutes = BARE_HOUR.test(before) && to - index >= 3 ? hourEnd : "";
    const withoutZone = before + minutes.padEnd(to - index) + text.slice(to);
    return { timeZone: zone.timeZone, text: withoutZone, from: index, to };
  }
  return undefined;
}

const namesZoneOutsideBrackets = (text: string) => namesZone(text.replace(TIME_IN_BRACKETS, ""));

/**
 * Reads the time that a zone stands behind. In `9am (14:00 UTC)` that is the one in brackets, and
 * the time before it says the same on a clock that is not named.
 */
function readClockBefore(zone: { readonly text: string; readonly from: number }, sentKey: string) {
  const bracket = IN_BRACKETS.exec(zone.text.slice(0, zone.from))?.index;
  const isClock = (words: string) => {
    const { dateKey, startMinute } = readTimeInText(words, sentKey);
    return dateKey === undefined && startMinute !== undefined;
  };
  const isSameDay = (words: string, dateKey: string | undefined) =>
    dateKey !== undefined && readTimeInText(words, sentKey).dateKey === dateKey;
  const wholeRead = readTimeInText(zone.text, sentKey);
  const outside = wholeRead.ranges.filter(
    (range) => bracket !== undefined && range.to <= bracket && isClock(slice(zone.text, range)),
  );
  const hasOwnClock = bracket !== undefined && /\d/.test(zone.text.slice(bracket, zone.from));
  const isSaidTwice = hasOwnClock && outside.length > 0;
  const text = isSaidTwice ? outside.reduce(blank, zone.text) : zone.text;
  const read = readTimeInText(text, sentKey);
  const withoutYears = text.replace(DATE_WITH_YEAR, (words, date: string) =>
    date.padEnd(words.length),
  );
  const withoutFirstDay = read.ranges.reduce(blank, withoutYears);
  const withoutTimes = readTimeInText(withoutFirstDay, sentKey)
    .ranges.filter((range) => isSameDay(slice(text, range), read.dateKey))
    .reduce(blank, withoutFirstDay);
  const clock = read.ranges.find(
    (range) =>
      MAY_SAY_WHEN.test(slice(text, range)) &&
      isClock(slice(text, range)) &&
      range.from < zone.from &&
      withoutTimes.slice(range.to, zone.from).trim() === "",
  );
  if (clock === undefined) return undefined;
  const isAnotherPlan = isSaidTwice && !SAME_TIME_BEFORE.test(text.slice(bracket, clock.from));
  const losesEnd = isSaidTwice && wholeRead.endMinute !== undefined && read.endMinute === undefined;
  return isAnotherPlan || losesEnd ? undefined : { text, read, clock };
}

/** Reads a text on the clock it names. Nothing when that clock cannot be known. */
export function readOnItsClock(clause: string, sentAt: number) {
  const text = writePlainly(clause);
  const named = findFirstZone(text);
  if (named !== undefined) {
    const { timeZone, ...zone } = named;
    const sentKey = readWallTime(sentAt, timeZone).dateKey;
    const reading = readClockBefore(zone, sentKey);
    if (reading === undefined) return undefined;
    const { clock, read } = reading;
    const isHalfASpan =
      SPAN_BEFORE.test(text.slice(0, clock.from)) || SPAN_BEHIND.test(text.slice(zone.to));
    const namesOther =
      namesZone(text.slice(0, clock.from)) || namesZoneOutsideBrackets(text.slice(zone.to));
    if (timeZone === undefined || isHalfASpan || namesOther) return undefined;
    return { text: reading.text, read, sentKey, zone: { timeZone, to: zone.to } };
  }
  if (namesZone(text) || OFFSET.test(text)) return undefined;
  const sentKey = readWallTime(sentAt).dateKey;
  return { text, read: readTimeInText(text, sentKey), sentKey, zone: undefined };
}
