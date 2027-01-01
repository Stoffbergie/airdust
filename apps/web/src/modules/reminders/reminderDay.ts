import type { CalendarEventItem } from "../../workspace/workspaceTypes.ts";
import { addDays } from "../calendar/times/calendarDates.ts";

const MINUTES_PER_DAY = 1440;
const MINUTE_MS = 60_000;
/** How long a reminder looks on the day, which is also the room it looks for. */
export const REMINDER_MINUTES = 30;
/** A reminder moves in steps of a quarter. */
const STEP_MINUTES = 15;

const USUAL_START = 525;
const USUAL_END = 1215;
const TONIGHT = 1140;
const MORNING = 540;

/** The part of a day on screen, in minutes since midnight. */
export interface DayRange {
  readonly from: number;
  readonly to: number;
}

/** A place on a day, in minutes since midnight. */
export interface DayPlace {
  readonly dateKey: string;
  readonly minute: number;
}

/** A place to move to with one press, without a time when there is no room. */
export interface QuickPlace {
  readonly label: string;
  readonly dateKey: string;
  readonly minute: number | undefined;
}

/** All hours of a day. */
export const WHOLE_DAY: DayRange = { from: 0, to: MINUTES_PER_DAY };

type DayEvents = ReadonlyArray<CalendarEventItem>;
/** A time at which there is no room. */
export type BusyTime = Pick<
  CalendarEventItem,
  "startAt" | "endAt" | "startHour" | "durationMinutes"
>;
type SlotResolver = (minute: number) => number | undefined;

function startOf(event: BusyTime): number {
  return Math.round(event.startHour * 60);
}

function endOf(event: BusyTime): number {
  return startOf(event) + event.durationMinutes;
}

/** The hours to show: a usual day, or more when something on it is earlier or later. */
export function findDayRange(events: DayEvents, minutes: ReadonlyArray<number>): DayRange {
  const starts = [...events.map(startOf), ...minutes];
  const ends = [...events.map(endOf), ...minutes.map((minute) => minute + REMINDER_MINUTES)];
  const from = Math.min(USUAL_START, ...starts.map((start) => Math.floor(start / 60) * 60 - 15));
  const to = Math.max(USUAL_END, ...ends.map((end) => Math.ceil(end / 60) * 60 + 15));
  return { from: Math.max(0, from), to: Math.min(MINUTES_PER_DAY, to) };
}

/** Whether a 30-minute reminder starting at `minute` is valid and clear of all busy events. */
export function isSlotFree(
  events: ReadonlyArray<BusyTime>,
  minute: number,
  resolveSlot?: SlotResolver,
): boolean {
  if (resolveSlot !== undefined) {
    const slotStart = resolveSlot(minute);
    if (slotStart === undefined) return false;
    const slotEnd = slotStart + REMINDER_MINUTES * MINUTE_MS;
    return !events.some((event) => event.startAt < slotEnd && event.endAt > slotStart);
  }
  return !events.some(
    (event) => startOf(event) < minute + REMINDER_MINUTES && endOf(event) > minute,
  );
}

/** The free time nearest to the one asked for, or nothing when the range has no free slot. */
export function findFreeMinute(
  events: DayEvents,
  asked: number,
  range: DayRange,
  resolveSlot?: SlotResolver,
): number | undefined {
  const last = range.to - REMINDER_MINUTES;
  if (range.from > last) return undefined;
  const firstStep = roundUpToStep(range.from);
  let best: number | undefined;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let minute = firstStep; minute <= last; minute += STEP_MINUTES) {
    if (!isSlotFree(events, minute, resolveSlot)) continue;
    const distance = Math.abs(minute - asked);
    if (distance < bestDistance || (distance === bestDistance && minute > (best ?? -1))) {
      best = minute;
      bestDistance = distance;
    }
  }
  return best;
}

/** The first free time from a quarter on, in one direction, or nothing when there is none. */
export function findFreeFrom(
  events: ReadonlyArray<BusyTime>,
  {
    start,
    direction,
    range,
    resolveSlot,
  }: { start: number; direction: 1 | -1; range: DayRange; resolveSlot?: SlotResolver | undefined },
): number | undefined {
  let minute = start;
  while (minute >= range.from && minute <= range.to - REMINDER_MINUTES) {
    if (isSlotFree(events, minute, resolveSlot)) return minute;
    minute += direction * STEP_MINUTES;
  }
  return undefined;
}

/** The next free time in one direction, or nothing when there is none. */
export function stepToFree(
  events: DayEvents,
  {
    minute,
    direction,
    range,
    resolveSlot,
  }: { minute: number; direction: 1 | -1; range: DayRange; resolveSlot?: SlotResolver | undefined },
): number | undefined {
  const last = Math.floor((range.to - REMINDER_MINUTES) / STEP_MINUTES) * STEP_MINUTES;
  const start =
    direction === 1
      ? Math.max(range.from, roundUpToStep(minute + 1))
      : Math.min(last, roundUpToStep(minute) - STEP_MINUTES);
  return findFreeFrom(events, { start, direction, range, resolveSlot });
}

/** The events of a day: all attended timed events for availability, and the visible ones to name. */
export interface QuickDayEvents {
  readonly busy: DayEvents;
  readonly shown: DayEvents;
}

/** The first free time after the next visible event, avoiding all busy events and hidden titles. */
function findPlaceAfterNext(day: QuickDayEvents, nowMinute: number, resolveSlot?: SlotResolver) {
  const ahead = day.shown
    .filter((event) => endOf(event) > nowMinute)
    .toSorted((a, b) => startOf(a) - startOf(b));
  const [next] = ahead;
  if (next === undefined) return undefined;
  const start = roundUpToStep(endOf(next));
  const minute = findFreeFrom(day.busy, { start, direction: 1, range: WHOLE_DAY, resolveSlot });
  if (minute === undefined) return undefined;
  const last = ahead
    .filter((event) => endOf(event) <= minute)
    .reduce((latest, event) => (endOf(event) > endOf(latest) ? event : latest), next);
  return { label: `After ${last.title}`, minute };
}

/**
 * The times offered under the day: after what comes next, tonight and tomorrow morning. Never
 * earlier than the words say, so an evening or a day without room has no time.
 */
export function findQuickPlaces(options: {
  /** The events of a day, or nothing while it is being read. */
  readonly readDay: (dateKey: string) => QuickDayEvents | undefined;
  readonly todayDateKey: string;
  readonly nowMinute: number;
  readonly resolveSlot?: ((dateKey: string, minute: number) => number | undefined) | undefined;
}): ReadonlyArray<QuickPlace> {
  const { readDay, todayDateKey, nowMinute, resolveSlot } = options;
  const tomorrowDateKey = addDays(todayDateKey, 1);
  const today = readDay(todayDateKey);
  const tomorrow = readDay(tomorrowDateKey);
  if (today === undefined || tomorrow === undefined) return [];
  const resolveFor = (dateKey: string): SlotResolver | undefined =>
    resolveSlot === undefined ? undefined : (minute) => resolveSlot(dateKey, minute);
  const findFrom = (events: DayEvents, dateKey: string, start: number) =>
    findFreeFrom(events, {
      start,
      direction: 1,
      range: WHOLE_DAY,
      resolveSlot: resolveFor(dateKey),
    });
  const afterNext = findPlaceAfterNext(today, nowMinute, resolveFor(todayDateKey));
  const evening = Math.max(TONIGHT, roundUpToStep(nowMinute));
  return [
    ...(afterNext === undefined ? [] : [{ ...afterNext, dateKey: todayDateKey }]),
    {
      label: "Tonight",
      dateKey: todayDateKey,
      minute: findFrom(today.busy, todayDateKey, evening),
    },
    {
      label: "Tomorrow",
      dateKey: tomorrowDateKey,
      minute: findFrom(tomorrow.busy, tomorrowDateKey, MORNING),
    },
  ];
}

/** The first quarter that is not over yet. */
export function roundUpToStep(minute: number): number {
  return Math.ceil(minute / STEP_MINUTES) * STEP_MINUTES;
}
