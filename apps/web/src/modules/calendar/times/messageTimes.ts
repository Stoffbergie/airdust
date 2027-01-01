// @effect-diagnostics globalDate:off
import {
  blank,
  findFirstZone,
  IN_BRACKETS,
  MAY_SAY_WHEN,
  readOnItsClock,
  slice,
} from "./namedClock.ts";
import { readTimeInText, type TextRange, type TimeInText } from "./timeInText.ts";
import {
  findMoment,
  findNextDay,
  namesZone,
  readNamedZone,
  readWallTime,
  type WallTime,
} from "./zoneClock.ts";

const CLAUSE_END = /[\n!?;]|(?<!\b(?:Mr|Mrs|Ms|Dr|Prof|St|[ap]\.m))\.(?=\s|$)|\b(?:or|and)\b/i;
const NOT_AHEAD = /\b(?:yesterday|ago|every|each|last (?:week|month|mon|tue|wed|thu|fri|sat|sun))/i;
const VAGUE_DAY = /^(?:[Nn]ext [Ww]eek|sat|sun)$/;
const WEEKDAY = /\b(?:mon|tue|wed|thu|fri|sat|sun)/i;
const DAY_OR =
  /\b(?:today|tomorrow|(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?),? or\s*$/i;
const DAY_OR_LENGTH = 20;
const JOINED_BEFORE = /\b(?:or|and)\s*$/i;
const ROUTINE =
  /(?<!\b(?:shall|should|can|could|would|will|if) )\b(?:i|we|you) (?:work|have)\b(?! \d[\d:.]*(?: ?[ap]\.?m\.?)? (?:free|available)\b)/i;
const THIS_DAY = /\b(?:this (?:morning|afternoon|evening)|today|tonight)\b/i;
/** All that a message may say beside a time without a day, for that to be a plan. */
const PROPOSAL_WORDS = new Set(
  (
    "yes yeah yep yup ok okay sure great good perfect fine cool nice alright sounds that that's " +
    "maybe perhaps say so then please hi hey hello at around about for with me you us we i i'm i'll " +
    "let let's lets shall should can could would will do does is are am how what if works work suits suit " +
    "free available meet meeting see speak talk chat call join catch up have lunch coffee"
  ).split(" "),
);
const OTHER_TIME_BEHIND =
  /^(?: ?(?:or|and|\/|,) ?(?:at )?\d{1,2}(?:[:.]\d{2})?(?: ?[ap]m)?)+ ?\(?(?:in )?/i;
/** Beside these words, an hour before the afternoon is not that hour or belongs to the next day. */
const AT_NIGHT = /\b(?:tonight|night(?! shift))\b/i;
const AFTERNOON_START = 13 * 60;
const MINUTE_MS = 60_000;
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
  /** What it is on the clock the message names, when that is another one than that of this Mac. */
  readonly said?:
    | { readonly dateKey: string; readonly startMinute: number; readonly timeZone: string }
    | undefined;
  /** The words before it in the same sentence. */
  readonly before: string;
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

type FoundTime = Omit<MessageTime, "before" | "said">;

/** Finds the first day that has a time of day beside it. A day alone is not a plan. */
function findDayAndClock(text: string, read: TimeInText, sentKey: string): FoundTime | undefined {
  const { startMinute, endMinute, lengthMinutes } = read;
  const day = findDay(text, read, sentKey);
  if (day === undefined || startMinute === undefined) return undefined;
  const { dateKey } = day;
  const parts = listParts(text, { ...read, dateKey }, sentKey);
  if (parts === undefined || !areTogether(parts)) return undefined;
  const from = parts[0]?.from ?? 0;
  const to = Math.max(day.to, parts.at(-1)?.to ?? 0);
  return { from, to, dateKey, startMinute, endMinute, lengthMinutes };
}

/** Counts the minutes on the clock from the start of a day to a time on that day or a later one. */
function countMinutes(dayKey: string, { dateKey, minute }: WallTime): number {
  return (Date.parse(dateKey) - Date.parse(dayKey)) / MINUTE_MS + minute;
}

/**
 * What a time is on the clock of this Mac, also one in another zone. Nothing when a clock skips
 * part of it.
 */
function readOnThisClock({ dateKey, startMinute, endMinute }: FoundTime, timeZone?: string) {
  const startAt = findMoment({ dateKey, minute: startMinute }, timeZone);
  if (startAt === undefined) return undefined;
  const start = readWallTime(startAt);
  const here = { dateKey: start.dateKey, startMinute: start.minute, endMinute: undefined };
  if (endMinute === undefined) return here;
  const endAt = findMoment({ dateKey, minute: endMinute }, timeZone);
  if (endAt === undefined) return undefined;
  const endMinuteHere = countMinutes(start.dateKey, readWallTime(endAt));
  return endMinuteHere > start.minute ? { ...here, endMinute: endMinuteHere } : undefined;
}

/** Puts a time that was found on the clock of this Mac, with the words that are pressed for it. */
function toMessageTime(
  clause: string,
  time: FoundTime,
  zone: { readonly timeZone: string; readonly to: number } | undefined,
): MessageTime | undefined {
  const { from, dateKey, startMinute } = time;
  const lastWord = from + clause.slice(from, Math.max(time.to, zone?.to ?? 0)).trimEnd().length;
  const closesBracket = clause[lastWord] === ")" && IN_BRACKETS.test(clause.slice(from, lastWord));
  const end = closesBracket ? lastWord + 1 : lastWord;
  const restOfHalf = clause[end - 1] === "." ? /^m\.?/i.exec(clause.slice(end))?.[0] : undefined;
  const found = { ...time, to: end + (restOfHalf?.length ?? 0), before: clause.slice(0, from) };
  const timeZone = zone?.timeZone;
  const here = readOnThisClock(time, timeZone);
  if (here === undefined) return undefined;
  const isSameHere = here.dateKey === dateKey && here.startMinute === startMinute;
  const said =
    timeZone === undefined || isSameHere ? undefined : { dateKey, startMinute, timeZone };
  return { ...found, ...here, said };
}

function findTimeWithDay(clause: string, sentAt: number): MessageTime | undefined {
  if (!MAY_SAY_WHEN.test(clause) || NOT_AHEAD.test(clause)) return undefined;
  const reading = readOnItsClock(clause, sentAt);
  if (reading === undefined) return undefined;
  const { text, read, sentKey, zone } = reading;
  const time = findDayAndClock(text, read, sentKey);
  if (time !== undefined && AT_NIGHT.test(clause) && time.startMinute < AFTERNOON_START) {
    return undefined;
  }
  const localKey = readWallTime(sentAt).dateKey;
  const isOtherDayHere = readTimeInText(text, localKey).dateKey !== read.dateKey;
  return time === undefined || isOtherDayHere ? undefined : toMessageTime(clause, time, zone);
}

/** Whether a zone further on may be meant for the time before too, as in `9 or 10 SA time`. */
function sharesZone(textBehind: string): boolean {
  const next = OTHER_TIME_BEHIND.exec(textBehind);
  return next !== null && readNamedZone(textBehind.slice(next[0].length)) !== undefined;
}

/**
 * Finds the time in a message that does no more than ask for it or agree on it, such as `Yes,
 * around 9 SA time?`. Without a day it is the next one after the message was sent.
 */
function findTimeAlone(message: string, sentAt: number): MessageTime | undefined {
  const reading = readOnItsClock(message, sentAt);
  if (reading === undefined) return undefined;
  const { text, read, sentKey, zone } = reading;
  const { startMinute, endMinute, lengthMinutes } = read;
  const clock = read.ranges.find((range) => {
    const words = slice(text, range);
    return MAY_SAY_WHEN.test(words) && readTimeInText(words, sentKey).startMinute !== undefined;
  });
  if (clock === undefined || startMinute === undefined || read.dateKey !== undefined) {
    return undefined;
  }
  const rest = read.ranges.reduce(blank, text).toLowerCase().replaceAll("’", "'");
  const isPlan = (rest.match(/[\p{L}\p{N}\p{Sc}%°#'❌✖✗✘🚫⛔👎🙅]+/gu) ?? []).every((word) =>
    PROPOSAL_WORDS.has(word),
  );
  const dateKey = isPlan ? findNextDay(sentAt, startMinute, zone?.timeZone) : undefined;
  if (
    dateKey === undefined ||
    ROUTINE.test(message) ||
    (THIS_DAY.test(message) && dateKey !== sentKey)
  )
    return undefined;
  const time = { ...clock, dateKey, startMinute, endMinute, lengthMinutes };
  return toMessageTime(message, time, zone);
}

/**
 * Reads the parts of a text one by one. A zone is only for its own part when that is a sentence
 * with a day and time, and else it may be meant for the times before it too.
 */
function listClauses(text: string, sentAt: number) {
  let start = 0;
  return text.split(CLAUSE_END).map((clause) => {
    const at = text.indexOf(clause, start);
    start = at + clause.length;
    const before = text.slice(Math.max(0, at - DAY_OR_LENGTH), at);
    const time = DAY_OR.test(before) ? undefined : findTimeWithDay(clause, sentAt);
    const hasZone = namesZone(clause) || findFirstZone(clause) !== undefined;
    const isJoined = JOINED_BEFORE.test(before);
    return { at, time, hasZone, sharesItsZone: hasZone && (time === undefined || isJoined) };
  });
}

/**
 * Finds where a text that was sent at this moment says when something is. A time without a day only
 * counts when the text is the whole message.
 */
export function findMessageTimes(
  text: string,
  { sentAt, isWholeMessage }: { readonly sentAt: number; readonly isWholeMessage: boolean },
): ReadonlyArray<MessageTime> {
  if (!MAY_SAY_WHEN.test(text)) return [];
  const clauses = listClauses(text, sentAt);
  const lastSharedZone = clauses.findLastIndex(({ sharesItsZone }) => sharesItsZone);
  const firstZone = clauses.findIndex(({ hasZone }) => hasZone);
  const found = clauses.flatMap(({ at, time, hasZone }, index) => {
    if (time === undefined) return [];
    const isZoneElsewhere = (firstZone !== -1 && firstZone < index) || lastSharedZone > index;
    const mayBeElsewhere = !hasZone && (isZoneElsewhere || sharesZone(text.slice(at + time.to)));
    return mayBeElsewhere ? [] : [{ ...time, from: at + time.from, to: at + time.to }];
  });
  const alone = found.length === 0 && isWholeMessage ? findTimeAlone(text, sentAt) : undefined;
  return alone === undefined ? found : [alone];
}

/** Names a plan after what stands before its time, such as `Meet Ms. Linh`. */
export function nameMessagePlan(before: string): string | undefined {
  const plan = PLAN.exec(before.slice(-MAX_READ_BEFORE))?.[0].trim().split(/\s+/) ?? [];
  const end = plan.findLastIndex((word) => !LOOSE_ENDS.has(word.toLowerCase()));
  const words = plan.slice(0, end + 1).join(" ");
  if (words === "" || words.length > MAX_NAME_LENGTH || NAMES_NOBODY.test(words)) return undefined;
  return words.charAt(0).toUpperCase() + words.slice(1);
}
