// @effect-diagnostics globalDate:off
import { DAY_MS } from "../../../../store/queryRows.ts";
import type { TimeRange } from "../../../search/searchTimeWords.ts";
import type { BusyDays } from "../../scoped/scopedCalendar.ts";
import { formatLocalIso } from "../../scoped/ScopedItem.ts";
import { ArgumentError } from "../callArguments.ts";
import { LOOKED_AT_BUSY_TIMES } from "../describeUse.ts";
import type { Reader } from "./entryLines.ts";
import { NO_CALENDAR } from "./eventLines.ts";
import { joinParts, oneLine, writeDay } from "./plainLines.ts";

const LENGTH = /^(\d{1,3})(m|h)$/;
const [DAY_START, DAY_END] = [8 * 60, 18 * 60];
const MINUTE_MS = 60_000;
const MOST_DAYS = 14;
const USUAL_DAYS = 7;
/** Five days, like Thursday to Monday, of which one can have an hour more for the clocks. */
const LONGEST_WITH_WEEKEND_MS = 5 * DAY_MS + 3_600_000;

/** Part of a day, in minutes since midnight. */
interface Slot {
  readonly from: number;
  readonly to: number;
}

/** Reads for how long a free time has to be, like `30m` or `1h`, in minutes. */
export function readLength(text: string): number {
  const [, amount, unit] = LENGTH.exec(text) ?? [];
  const minutes = Number(amount) * (unit === "h" ? 60 : 1);
  if (minutes > 0 && minutes <= DAY_END - DAY_START) return minutes;
  throw new ArgumentError(`free: has to be a time like 30m or 1h, up to 10h`);
}

function toMinutes(clock: string): number {
  const [hours, minutes] = clock.split(":").map(Number);
  return (hours ?? 0) * 60 + (minutes ?? 0);
}

function writeClock(minutes: number): string {
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60];
  return `${String(hours).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
}

const writeSlot = ({ from, to }: Slot) => `${writeClock(from)}-${writeClock(to)}`;

function readSlots(times: ReadonlyArray<string> = []): ReadonlyArray<Slot> {
  return times.map((time) => {
    const [from = "", to = ""] = time.split("-");
    return { from: toMinutes(from), to: toMinutes(to) };
  });
}

/** Lists what is left of a day between times that are taken. */
function listFree(day: Slot, taken: ReadonlyArray<Slot>): ReadonlyArray<Slot> {
  const free: Array<Slot> = [];
  let from = day.from;
  for (const slot of taken.toSorted((a, b) => a.from - b.from)) {
    if (slot.from > from) free.push({ from, to: Math.min(slot.from, day.to) });
    from = Math.max(from, slot.to);
  }
  return [...free, { from, to: day.to }];
}

/** Lists the days to look at in a time, without weekends when it is long. */
function listDays({ fromMs: startMs, toMs: endMs }: TimeRange): ReadonlyArray<string> {
  if (endMs <= startMs) return [];
  const isLong = endMs - startMs > LONGEST_WITH_WEEKEND_MS;
  const start = new Date(startMs);
  const noons = Array.from({ length: MOST_DAYS }, (_, step) =>
    new Date(start.getFullYear(), start.getMonth(), start.getDate() + step, 12).getTime(),
  );
  return noons
    .filter((noonMs) => new Date(noonMs).setHours(0, 0, 0, 0) < endMs)
    .filter((noonMs) => !isLong || new Date(noonMs).getDay() % 6 !== 0)
    .map((noonMs) => formatLocalIso(noonMs).slice(0, 10));
}

/** What to look for: for how many minutes, and in which days. */
interface FreeRequest {
  readonly minutes: number;
  readonly range: TimeRange | undefined;
  readonly nowMs: number;
}

/** Gives the minute of a day that the clock shows at a moment, and its end when that is later. */
function readClock(day: string, atMs: number): number {
  if (atMs >= new Date(`${day}T24:00`).getTime()) return DAY_MS / MINUTE_MS;
  const at = new Date(atMs);
  return at.getHours() * 60 + at.getMinutes();
}

/** Gives the part of a day to look at: what is asked for, in the usual hours. */
function pickHours(day: string, { fromMs, toMs }: TimeRange): Slot {
  const midnightMs = new Date(`${day}T00:00`).getTime();
  const from = fromMs <= midnightMs ? 0 : readClock(day, fromMs);
  return { from: Math.max(DAY_START, from), to: Math.min(DAY_END, readClock(day, toMs)) };
}

/** What to say about a day: for how many minutes, and in which time. */
interface FreeDay {
  readonly day: string;
  readonly minutes: number;
  readonly range: TimeRange;
}

function writeFreeDay({ day, minutes, range }: FreeDay, busy: BusyDays, { now }: Reader) {
  const { from, to } = pickHours(day, range);
  const maybe = readSlots(busy.maybe[day]).filter((slot) => slot.to > from && slot.from < to);
  const free = listFree({ from, to }, readSlots(busy.busy[day]))
    .filter((slot) => slot.to - slot.from >= minutes)
    .map(writeSlot);
  const wholeDays = busy.wholeDays.filter(
    ({ start, lastDay }) => start.slice(0, 10) <= day && day <= lastDay,
  );
  return `${writeDay(day, now)}: ${joinParts(
    [
      free.length === 0 ? "nothing" : free.join(", "),
      maybe.length === 0 ? "" : `not answered yet: ${maybe.map(writeSlot).join(", ")}`,
      ...wholeDays.map(({ title }) => `all day: ${oneLine(title)}`),
    ],
    "; ",
  )}`;
}

const toNextMinute = (atMs: number) => Math.ceil(atMs / MINUTE_MS) * MINUTE_MS;

/** Gives the time to look at from now on, for a moment one that is long enough from there. */
function pickRange({ range, minutes, nowMs }: FreeRequest): TimeRange {
  if (range === undefined) {
    const lastMs = nowMs + USUAL_DAYS * DAY_MS;
    return { fromMs: toNextMinute(nowMs), toMs: new Date(lastMs).setHours(24, 0, 0, 0) };
  }
  const isMoment = range.toMs - range.fromMs === MINUTE_MS;
  const startMs = toNextMinute(range.fromMs);
  const toMs = isMoment ? startMs + minutes * MINUTE_MS : range.toMs;
  return { fromMs: Math.max(toNextMinute(nowMs), startMs), toMs };
}

/** Says when the person has time, by day. */
export function writeFreeTimes(asked: FreeRequest, reader: Reader): string {
  const { minutes } = asked;
  const range = pickRange(asked);
  const days = listDays(range);
  const [first, last] = [days[0], days.at(-1)];
  if (first === undefined || last === undefined) return "That time is over.";
  const searched = {
    fromMs: new Date(`${first}T00:00`).getTime(),
    toMs: new Date(`${last}T24:00`).getTime(),
  };
  const busy = reader.scoped.calendar.listBusyTimes(searched);
  if (busy === undefined) return NO_CALENDAR;
  reader.scoped.recordUse(LOOKED_AT_BUSY_TIMES);
  const hours = writeSlot({ from: DAY_START, to: DAY_END });
  const lengthMs = range.toMs - range.fromMs;
  return [
    `Free for ${String(minutes)} minutes or more, looking at ${hours}`,
    ...days.map((day) => writeFreeDay({ day, minutes, range }, busy, reader)),
    ...(lengthMs > LONGEST_WITH_WEEKEND_MS ? ["Weekends are left out."] : []),
    ...(lengthMs > MOST_DAYS * DAY_MS
      ? [`Only the first ${String(MOST_DAYS)} days were looked at.`]
      : []),
  ].join("\n");
}
