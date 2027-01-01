// @effect-diagnostics globalDate:off
import type { CalendarEventView } from "@airdust/contracts";

import { DAY_MS } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import type { TableReads } from "../../../store/TableChanges.ts";
import { toWallClock } from "./calendarDaySlices.ts";
import { type CalendarViewContext, queryVisibleCalendarEvents } from "./CalendarViewQuery.ts";

const HOUR_MS = 60 * 60_000;

/** The events of around now. */
interface CalendarOfNow {
  readonly events: ReadonlyArray<CalendarEventView>;
  /** Another number for every list that was read. */
  readonly version: number;
}

interface KeptEvents extends CalendarOfNow {
  readonly period: string;
  readonly reads: TableReads;
}

const keptEvents = new WeakMap<StoreDb, KeptEvents>();
let readCount = 0;

/**
 * Lists the events from last month into the next, which is the same list until the calendar changes
 * or an hour begins, as an answer or a change that waits for Apple Calendar only counts for a
 * while. Meetings are looked for several times a minute, and reading the calendar each time is most
 * of that work. `past` tells how it was when the list was read.
 */
export function readCalendarOfNow(
  store: StoreDb,
  { mode, nowMs }: CalendarViewContext,
): CalendarOfNow {
  const useUtc = mode === "local-fixtures";
  const { year, monthIndex, dateKey } = toWallClock(nowMs, useUtc);
  const startOfMonth = (month: number) =>
    useUtc ? Date.UTC(year, month, 1) : new Date(year, month, 1).getTime();
  const rangeStartMs = startOfMonth(monthIndex) - 7 * DAY_MS;
  const rangeEndMs = startOfMonth(monthIndex + 1) + 14 * DAY_MS;
  const hour = Math.floor(nowMs / HOUR_MS);
  const period = [mode, dateKey, hour, process.env["TZ"], rangeStartMs, rangeEndMs].join(" ");
  const kept = keptEvents.get(store);
  if (kept?.period === period && store.tableChanges.isUnchanged(kept.reads)) return kept;
  const { value, reads } = store.tableChanges.record(() =>
    queryVisibleCalendarEvents(store.db, { mode, nowMs, rangeStartMs, rangeEndMs }),
  );
  readCount += 1;
  const current = { period, events: value, reads, version: readCount };
  keptEvents.set(store, current);
  return current;
}

/** Lists the events of now in a part of the time. One past midnight is there with that day. */
export function readCalendarBetween(
  store: StoreDb,
  context: CalendarViewContext,
  range: { readonly startMs: number; readonly endMs: number },
): ReadonlyArray<CalendarEventView> {
  const { dateKey } = toWallClock(range.startMs, context.mode === "local-fixtures");
  return readCalendarOfNow(store, context).events.filter(
    (event) =>
      event.startAt < range.endMs && event.endAt > range.startMs && event.dateKey >= dateKey,
  );
}
