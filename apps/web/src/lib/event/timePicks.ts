// @effect-diagnostics globalDate:off
import { addDays, buildMonthCells } from "../calendarDates.ts";
import { formatLength, formatMinute } from "./formTimes.ts";

const STEP = 15;
const LONGER_STEP = 30;
const DAY_MINUTES = 24 * 60;
const LONGEST = 8 * 60;

/** A time in the list, with how long the event is then for an end. */
export interface TimePick {
  readonly minute: number;
  readonly label: string;
  readonly length?: string | undefined;
}

/** Every quarter of an hour of a day, to start at. */
export const START_PICKS: ReadonlyArray<TimePick> = Array.from(
  { length: DAY_MINUTES / STEP },
  (_, index) => ({ minute: index * STEP, label: formatMinute(index * STEP) }),
);

/** Ends after a start: by the quarter for the first hour, by the half after that. */
export function listEndPicks(startMinute: number): ReadonlyArray<TimePick> {
  const picks: Array<TimePick> = [];
  for (let length = STEP; length <= LONGEST; length += length < 60 ? STEP : LONGER_STEP) {
    const minute = startMinute + length;
    picks.push({ minute, label: formatMinute(minute), length: formatLength(length) });
  }
  return picks;
}

/** The weeks of a month in a day picker, without a last one that is all next month. */
export function listPickerDays(dateKey: string) {
  const cells = buildMonthCells(dateKey);
  return cells.at(35)?.out === true ? cells.slice(0, 35) : cells;
}

/** The Monday after a day. */
export function nextMonday(todayKey: string): string {
  const weekday = new Date(`${todayKey}T00:00:00Z`).getUTCDay();
  return addDays(todayKey, (8 - weekday) % 7 || 7);
}
