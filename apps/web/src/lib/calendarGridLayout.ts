import { isAllDayLike, isAttended } from "@airdust/shared/calendarLayout";

import { toDateKey } from "./calendarDates.ts";
import type { CalendarEventItem } from "./workspaceTypes.ts";

const MIN_BLOCK_HOURS = 0.25;
/** The part of the width that is left for meetings that are off, next to those that go on. */
const UNATTENDED_SHARE = 0.2;

export const HOURS_PER_DAY = 24;
/** The hour lines of a day, midnight at both ends included. */
export const GRID_HOURS = Array.from({ length: HOURS_PER_DAY + 1 }, (_, hour) => hour);

function findVisibleEnd(ev: CalendarEventItem): number {
  return ev.startHour + Math.max(MIN_BLOCK_HOURS, ev.durationMinutes / 60);
}

/**
 * Finds the hour to open the grid at. Parts that run on from the night before only count when
 * nothing else is shown.
 */
export function findOpeningHour(
  timedEvents: ReadonlyArray<CalendarEventItem>,
  useUtc: boolean,
): number {
  const starting = timedEvents.filter((ev) => toDateKey(ev.startAt, useUtc) === ev.dateKey);
  const opening = starting.length > 0 ? starting : timedEvents;
  return Math.min(8, ...opening.map((ev) => Math.floor(ev.startHour)));
}

/** Puts events next to each other within a part of the width of the day. */
function placeInColumns(
  events: ReadonlyArray<CalendarEventItem>,
  { from, share }: { readonly from: number; readonly share: number },
): Array<CalendarEventItem> {
  const colEnds: Array<number> = [];
  const placed = events.map((ev) => {
    const freeCol = colEnds.findIndex((end) => end <= ev.startHour);
    const col = freeCol === -1 ? colEnds.length : freeCol;
    colEnds[col] = findVisibleEnd(ev);
    return { ev, col };
  });
  const conflictColumns = colEnds.length / share;
  return placed.map(({ ev, col }) => ({
    ...ev,
    conflictColumn: col + from * conflictColumns,
    conflictColumns,
  }));
}

function placeCluster(cluster: ReadonlyArray<CalendarEventItem>): Array<CalendarEventItem> {
  const attended = cluster.filter(isAttended);
  if (attended.length === 0 || attended.length === cluster.length) {
    return placeInColumns(cluster, { from: 0, share: 1 });
  }
  const unattended = cluster.filter((ev) => !isAttended(ev));
  const attendedShare = 1 - UNATTENDED_SHARE;
  return [
    ...placeInColumns(attended, { from: 0, share: attendedShare }),
    ...placeInColumns(unattended, { from: attendedShare, share: UNATTENDED_SHARE }),
  ].toSorted((a, b) => a.startHour - b.startHour);
}

/** Recomputes side-by-side overlap columns for timed events on a single day. */
export function recomputeVisibleOverlapColumns(
  dayEvents: ReadonlyArray<CalendarEventItem>,
): Array<CalendarEventItem> {
  const sorted = [...dayEvents].sort(
    (a, b) => a.startHour - b.startHour || b.durationMinutes - a.durationMinutes,
  );
  const clusters: Array<Array<CalendarEventItem>> = [];
  let current: Array<CalendarEventItem> = [];
  let clusterEnd = -1;
  for (const ev of sorted) {
    const end = findVisibleEnd(ev);
    if (current.length > 0 && ev.startHour < clusterEnd) {
      current.push(ev);
      clusterEnd = Math.max(clusterEnd, end);
    } else {
      if (current.length > 0) clusters.push(current);
      current = [ev];
      clusterEnd = end;
    }
  }
  if (current.length > 0) clusters.push(current);

  return clusters.flatMap(placeCluster);
}

/** Partitions calendar events across visible period date keys into all-day vs timed buckets. */
export function partitionPeriodEvents(
  events: ReadonlyArray<CalendarEventItem>,
  colDateKeys: ReadonlySet<string>,
  useUtc: boolean,
) {
  const allDayByDate = new Map<string, Array<CalendarEventItem>>();
  const timedByDate = new Map<string, Array<CalendarEventItem>>();
  const allTimed: Array<CalendarEventItem> = [];
  let hasAllDay = false;

  for (const ev of events) {
    if (!colDateKeys.has(ev.dateKey)) continue;
    if (isAllDayLike(ev)) {
      hasAllDay = true;
      const list = allDayByDate.get(ev.dateKey) ?? [];
      list.push(ev);
      allDayByDate.set(ev.dateKey, list);
    } else {
      allTimed.push(ev);
      const list = timedByDate.get(ev.dateKey) ?? [];
      list.push(ev);
      timedByDate.set(ev.dateKey, list);
    }
  }

  return { allDayByDate, timedByDate, hasAllDay, openingHour: findOpeningHour(allTimed, useUtc) };
}
