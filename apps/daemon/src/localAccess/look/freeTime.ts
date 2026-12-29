// @effect-diagnostics globalDate:off
import { DAY_MS } from "../../store/queryRows.ts";
import type { BusyDays } from "../../store/scopedCalendar.ts";
import { formatLocalIso } from "../../store/ScopedItem.ts";
import type { TimeRange } from "../../store/searchTimeWords.ts";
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
/** Two days, of which one can have an hour more when the clocks change. */
const LONGEST_WEEKEND_MS = 49 * 3_600_000;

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

/** Lists the days to look at, without weekends when that is more than two days. */
function listDays(range: TimeRange | undefined, nowMs: number): ReadonlyArray<string> {
  const startMs = Math.max(nowMs, range?.fromMs ?? 0);
  const endMs = range?.toMs ?? nowMs + USUAL_DAYS * DAY_MS;
  if (endMs <= startMs) return [];
  const isLong = endMs - startMs > LONGEST_WEEKEND_MS;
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

/** Gives the part of a day to look at: what is asked for, from now on and in the usual hours. */
function pickHours(day: string, { range, nowMs }: FreeRequest): Slot {
  const midnightMs = new Date(`${day}T00:00`).getTime();
  const toMinute = (atMs: number) => Math.ceil((atMs - midnightMs) / MINUTE_MS);
  return {
    from: Math.max(DAY_START, toMinute(Math.max(nowMs, range?.fromMs ?? 0))),
    to: Math.min(DAY_END, toMinute(range?.toMs ?? Infinity)),
  };
}

function writeFreeDay(day: string, busy: BusyDays, request: FreeRequest, { now }: Reader) {
  const { minutes } = request;
  const { from, to } = pickHours(day, request);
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

/** Takes a moment as the start of a time that is long enough. */
function widenMoment(range: TimeRange, minutes: number): TimeRange {
  return { ...range, toMs: Math.max(range.toMs, range.fromMs + minutes * MINUTE_MS) };
}

/** Says when the person has time, by day. */
export function writeFreeTimes(asked: FreeRequest, reader: Reader): string {
  const { minutes, nowMs } = asked;
  const range = asked.range && widenMoment(asked.range, minutes);
  const request = { ...asked, range };
  const days = listDays(range, nowMs);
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
  const isCut = (range?.toMs ?? 0) - Math.max(nowMs, range?.fromMs ?? 0) > MOST_DAYS * DAY_MS;
  return [
    `Free for ${String(minutes)} minutes or more, looking at ${hours}`,
    ...days.map((day) => writeFreeDay(day, busy, request, reader)),
    ...(isCut
      ? [`Only the first ${String(MOST_DAYS)} days were looked at, without weekends.`]
      : []),
  ].join("\n");
}
