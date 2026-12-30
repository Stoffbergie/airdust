// @effect-diagnostics globalDate:off
import type { CalendarEventView } from "@airdust/contracts";

import { toWallClock } from "./calendarDaySlices.ts";
import { type CalendarViewContext, queryVisibleCalendarEvents } from "./CalendarViewQuery.ts";
import { DAY_MS } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";
import type { TableReads } from "./TableChanges.ts";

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
 * or a day begins. Meetings are looked for several times a minute, and reading the calendar each
 * time is most of that work. `past` tells how it was when the list was read.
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
  const period = [mode, dateKey, process.env["TZ"], rangeStartMs, rangeEndMs].join(" ");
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

/** Lists the events of now that take place in a part of the time. */
export function readCalendarBetween(
  store: StoreDb,
  context: CalendarViewContext,
  range: { readonly startMs: number; readonly endMs: number },
): ReadonlyArray<CalendarEventView> {
  return readCalendarOfNow(store, context).events.filter(
    (event) => event.startAt < range.endMs && event.endAt > range.startMs,
  );
}
