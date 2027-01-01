import type { BusyTimesView } from "@airdust/contracts";
import { isAttended } from "@airdust/shared/calendar/calendarLayout";

import type { CalendarEventItem } from "../../../workspace/workspaceTypes.ts";
import type { EventSpan } from "../views/calendarEventTimes.ts";
import { addDays, parseDateKey, toDateKey } from "./calendarDates.ts";
import { atMinute, MINUTE_MS, toMinute } from "./formTimes.ts";

const DAY_START = 9 * 60;
const DAY_END = 18 * 60;
const LUNCH = { from: 12 * 60, to: 14 * 60 + 30 };
const NEAR_REACH = 600;
const PICK_STEP = 30;
const PICK_DAYS = 14;
const MAX_PICKS = 3;

/** Someone who is invited, with their busy times as far as those are known. */
export interface PersonTimes {
  readonly email: string;
  readonly name: string;
  readonly isKnown: boolean;
  readonly busy: BusyTimesView["busy"];
}

/** Everything that decides whether a time is free. */
export interface TimesToAvoid {
  /** Events of the reader on the days around the one shown, without the event itself. */
  readonly own: ReadonlyArray<CalendarEventItem>;
  readonly people: ReadonlyArray<PersonTimes>;
  readonly nowMs: number;
  readonly useUtc: boolean;
}

type Span = Pick<EventSpan, "startAt" | "endAt">;

function overlaps(a: Span, b: Span): boolean {
  return a.startAt < b.endAt && a.endAt > b.startAt;
}

/** The event of the reader that is on at that time, the first to start. */
export function findOwnClash(
  span: Span,
  own: ReadonlyArray<CalendarEventItem>,
): CalendarEventItem | undefined {
  return own
    .filter((event) => isAttended(event) && !event.isAllDay && overlaps(span, event))
    .toSorted((a, b) => a.startAt - b.startAt)[0];
}

/** The people who are known to be busy at that time. */
export function findBusyPeople(
  span: Span,
  people: ReadonlyArray<PersonTimes>,
): ReadonlyArray<PersonTimes> {
  return people.filter((person) => person.busy.some((busy) => overlaps(span, busy)));
}

/** Whether nobody whose calendar is known has something else on. */
export function isFree(span: Span, avoid: TimesToAvoid): boolean {
  return (
    findOwnClash(span, avoid.own) === undefined && findBusyPeople(span, avoid.people).length === 0
  );
}

/** The free starts that are closest on the same working day, on whole steps, in order of time. */
export function listNearFree(
  times: Span,
  avoid: TimesToAvoid,
  options: { readonly count: number; readonly stepMinutes: number },
): Array<number> {
  const { useUtc, nowMs } = avoid;
  const { count, stepMinutes } = options;
  const dateKey = toDateKey(times.startAt, useUtc);
  const length = times.endAt - times.startAt;
  const maxStart = DAY_END - length / MINUTE_MS;
  const minutes = new Set<number>();
  for (let minute = DAY_START; minute <= maxStart; minute += stepMinutes) minutes.add(minute);
  const startMinute = toMinute(times.startAt, dateKey, useUtc);
  const offset = (((startMinute - DAY_START) % stepMinutes) + stepMinutes) % stepMinutes;
  if (offset !== 0) {
    for (let minute = DAY_START + offset; minute <= maxStart; minute += stepMinutes) {
      minutes.add(minute);
    }
  }
  const candidates: Array<number> = [];
  for (const minute of minutes) {
    const startAt = atMinute(dateKey, minute, useUtc);
    const isNear = Math.abs(startAt - times.startAt) <= NEAR_REACH * MINUTE_MS;
    if (isNear && startAt > nowMs && isFree({ startAt, endAt: startAt + length }, avoid)) {
      candidates.push(startAt);
    }
  }
  return candidates
    .toSorted((a, b) => Math.abs(a - times.startAt) - Math.abs(b - times.startAt) || a - b)
    .slice(0, count)
    .toSorted((a, b) => a - b);
}

function pickOnDay(
  dateKey: string,
  times: Span,
  options: { readonly avoid: TimesToAvoid; readonly isLunch: boolean },
): Array<number> {
  const { avoid, isLunch } = options;
  const length = times.endAt - times.startAt;
  const lengthMinutes = length / MINUTE_MS;
  const hours = isLunch ? LUNCH : { from: DAY_START, to: DAY_END };
  const isChosenDay = toDateKey(times.startAt, avoid.useUtc) === dateKey;
  const picks =
    isChosenDay && times.startAt > avoid.nowMs && isFree(times, avoid) ? [times.startAt] : [];
  for (let minute = hours.from; minute + lengthMinutes <= hours.to; minute += PICK_STEP) {
    if (picks.length === 2) break;
    const startAt = atMinute(dateKey, minute, avoid.useUtc);
    const isApart = picks.every(
      (other) => Math.abs(startAt - other) >= Math.max(120 * MINUTE_MS, length),
    );
    const isOpen = startAt > avoid.nowMs && isFree({ startAt, endAt: startAt + length }, avoid);
    if (isOpen && isApart) picks.push(startAt);
  }
  return picks.toSorted((a, b) => a - b);
}

/** A few times in the coming working days when nobody has something else on. */
function findGoodTimes(
  times: Span,
  options: {
    readonly fromDateKey: string;
    readonly avoid: TimesToAvoid;
    readonly isLunch: boolean;
  },
): Array<number> {
  const picks: Array<number> = [];
  for (let offset = 0; offset < PICK_DAYS && picks.length < MAX_PICKS; offset += 1) {
    const dateKey = addDays(options.fromDateKey, offset);
    const { weekday } = parseDateKey(dateKey);
    if (weekday === 0 || weekday === 6) continue;
    picks.push(...pickOnDay(dateKey, times, options));
  }
  return picks.slice(0, MAX_PICKS);
}

const LUNCH_RE = /\blunch\b/i;

/** Good times for a form event, starting from `goodFrom`. Empty for all-day or solo events. */
export function listGoodTimes(
  form: { readonly title: string; readonly times: EventSpan },
  goodFrom: number,
  avoid: TimesToAvoid,
): Array<number> {
  if (form.times.isAllDay || avoid.people.length === 0) return [];
  const length = form.times.endAt - form.times.startAt;
  return findGoodTimes(
    { startAt: goodFrom, endAt: goodFrom + length },
    {
      fromDateKey: toDateKey(Math.max(avoid.nowMs, goodFrom), avoid.useUtc),
      avoid,
      isLunch: LUNCH_RE.test(form.title),
    },
  );
}
