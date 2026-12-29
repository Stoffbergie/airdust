// @effect-diagnostics globalDate:off
import { readTimeInText, type TextRange, type TimeInText } from "./timeInText.ts";

const CLAUSE_END = /[\n!?;]|(?<!\b(?:Mr|Mrs|Ms|Dr|Prof|St|[ap]\.m))\.(?=\s|$)|\b(?:or|and)\b/i;
const MAY_SAY_WHEN = /\d|\bnoon\b/i;
const NOT_AHEAD = /\b(?:yesterday|ago|every|each|last (?:week|month|mon|tue|wed|thu|fri|sat|sun))/i;
const VAGUE_DAY = /^(?:[Nn]ext [Ww]eek|sat|sun)$/;
const WEEKDAY = /\b(?:mon|tue|wed|thu|fri|sat|sun)/i;
const DAY_OR =
  /\b(?:today|tomorrow|(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?),? or\s*$/i;
const DAY_OR_LENGTH = 20;
const HALF_WITH_DOTS = /\b([ap])\.m\b\.?/gi;
const DAY_MS = 86_400_000;
const MAX_WORDS_BETWEEN = 30;
const YEAR_BEHIND = /^,? ((?:19|20)\d{2})\b(?![:.]\d)/;
const MAX_DAYS_AHEAD = 300;
const MAX_NAME_LENGTH = 48;
const MAX_READ_BEFORE = 200;
const PLAN =
  /\b(?:meet(?:ing)?|dinner|lunch|breakfast|brunch|coffee|drinks|party|appointment|interview|viewing|call|visit|training|class|lesson|flight|inspection|pick-?up|delivery|demo|review|workshop)\b[^,:()]*$/i;
const LOOSE_ENDS = new Set(
  "at on for is are will would be by from around happening start starts starting".split(" "),
);
const NAMES_NOBODY = /^meet(?: with)?(?: (?:you|me|us|up|them|there|again))*$/i;

/** The words of a message that say when something is, counted from the day it was sent. */
export interface MessageTime extends TextRange {
  readonly dateKey: string;
  readonly startMinute: number;
  readonly endMinute?: number | undefined;
  readonly lengthMinutes?: number | undefined;
  /** The words before it in the same sentence. */
  readonly before: string;
}

const slice = (text: string, range: TextRange) => text.slice(range.from, range.to);
const blank = (text: string, { from, to }: TextRange) =>
  text.slice(0, from) + " ".repeat(to - from) + text.slice(to);

/** Writes `p.m.` as `pm` with the text kept as long as it was. */
function joinHalves(text: string): string {
  return text.replace(HALF_WITH_DOTS, (words, half: string) => `${half}m`.padEnd(words.length));
}

/** Whether `Wednesday` beside a date can be that date, although the next Wednesday is another one. */
function isSameWeekday(weekdayKey: string, dateKey: string): boolean {
  return ((Date.parse(weekdayKey) - Date.parse(dateKey)) / DAY_MS) % 7 === 0;
}

/** The words for the day and for the time of day, in the order they stand in. */
function listParts(
  text: string,
  read: TimeInText,
  sentKey: string,
): ReadonlyArray<TextRange> | undefined {
  const readWords = (range: TextRange) => readTimeInText(slice(text, range), sentKey);
  const days = read.ranges.filter((range) => readWords(range).dateKey !== undefined);
  const clocks = read.ranges.filter((range) => {
    const words = readWords(range);
    return words.dateKey === undefined && words.startMinute !== undefined;
  });
  const hasClock = clocks.some((range) => MAY_SAY_WHEN.test(slice(text, range)));
  if (!hasClock || days.some((range) => VAGUE_DAY.test(slice(text, range)))) return undefined;
  const other = readTimeInText(read.ranges.reduce(blank, text), sentKey);
  const dayTwice = other.dateKey === undefined ? [] : other.ranges.slice(0, 1);
  if (other.dateKey !== undefined && other.dateKey !== read.dateKey) {
    const saysWeekday = [...days, ...dayTwice].some((range) => WEEKDAY.test(slice(text, range)));
    const { dateKey = "" } = read;
    if (!saysWeekday || !isSameWeekday(other.dateKey, dateKey)) return undefined;
  }
  return [...days, ...clocks, ...dayTwice].toSorted((a, b) => a.from - b.from);
}

function areTogether(parts: ReadonlyArray<TextRange>): boolean {
  return parts.every((part, index) => {
    const next = parts[index + 1];
    return next === undefined || next.from - part.to <= MAX_WORDS_BETWEEN;
  });
}

/**
 * Finds the words for the day, with the year that follows them. Without a year, a date that comes
 * round again only in most of a year has just passed.
 */
function findDay(
  text: string,
  read: TimeInText,
  sentKey: string,
): { readonly dateKey: string; readonly to: number } | undefined {
  const range = read.ranges.find(
    (words) => readTimeInText(slice(text, words), sentKey).dateKey !== undefined,
  );
  if (read.dateKey === undefined || range === undefined) return undefined;
  const [words = "", year] = YEAR_BEHIND.exec(text.slice(range.to)) ?? [];
  if (year !== undefined) {
    const dateKey = `${year}${read.dateKey.slice(4)}`;
    const exists = new Date(dateKey).toISOString().startsWith(dateKey);
    return exists ? { dateKey, to: range.to + words.length } : undefined;
  }
  const daysAhead = (Date.parse(read.dateKey) - Date.parse(sentKey)) / DAY_MS;
  return daysAhead > MAX_DAYS_AHEAD ? undefined : { dateKey: read.dateKey, to: range.to };
}

/** Finds the first day that has a time of day beside it. A day or a time alone is not a plan. */
function readClause(clause: string, sentKey: string): MessageTime | undefined {
  if (!MAY_SAY_WHEN.test(clause) || NOT_AHEAD.test(clause)) return undefined;
  const text = joinHalves(clause);
  const read = readTimeInText(text, sentKey);
  const { startMinute, endMinute, lengthMinutes } = read;
  const day = findDay(text, read, sentKey);
  if (day === undefined || startMinute === undefined) return undefined;
  const { dateKey } = day;
  const parts = listParts(text, { ...read, dateKey }, sentKey);
  if (parts === undefined || !areTogether(parts)) return undefined;
  const from = parts[0]?.from ?? 0;
  const end = from + text.slice(from, Math.max(day.to, parts.at(-1)?.to ?? 0)).trimEnd().length;
  const restOfHalf = clause[end - 1] === "." ? /^m\.?/i.exec(clause.slice(end))?.[0] : undefined;
  const to = end + (restOfHalf?.length ?? 0);
  return {
    from,
    to,
    before: clause.slice(0, from),
    dateKey,
    startMinute,
    endMinute,
    lengthMinutes,
  };
}

/** Finds where a message that was sent on this day says on which day and at what time something is. */
export function findMessageTimes(text: string, sentKey: string): ReadonlyArray<MessageTime> {
  if (!MAY_SAY_WHEN.test(text)) return [];
  const found: Array<MessageTime> = [];
  let start = 0;
  for (const clause of text.split(CLAUSE_END)) {
    const at = text.indexOf(clause, start);
    const isEitherDay = DAY_OR.test(text.slice(Math.max(0, at - DAY_OR_LENGTH), at));
    const time = isEitherDay ? undefined : readClause(clause, sentKey);
    if (time !== undefined) found.push({ ...time, from: at + time.from, to: at + time.to });
    start = at + clause.length;
  }
  return found;
}

/** Names a plan after what stands before its time, such as `Meet Ms. Linh`. */
export function nameMessagePlan(before: string): string | undefined {
  const plan = PLAN.exec(before.slice(-MAX_READ_BEFORE))?.[0].trim().split(/\s+/) ?? [];
  const end = plan.findLastIndex((word) => !LOOSE_ENDS.has(word.toLowerCase()));
  const words = plan.slice(0, end + 1).join(" ");
  if (words === "" || words.length > MAX_NAME_LENGTH || NAMES_NOBODY.test(words)) return undefined;
  return words.charAt(0).toUpperCase() + words.slice(1);
}
