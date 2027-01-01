import { isAttended } from "@airdust/shared/calendar/calendarLayout";

import type { CalendarEventItem } from "../../../workspace/workspaceTypes.ts";
import { toDateKey } from "../times/calendarDates.ts";

const MIN_BLOCK_HOURS = 0.25;
/** What takes up room on a day: an event or a task. */
export type Placeable = Pick<
  CalendarEventItem,
  | "startHour"
  | "durationMinutes"
  | "conflictColumn"
  | "conflictColumns"
  | "isCancelled"
  | "isUnsent"
  | "rsvpStatus"
>;

/** The part of the width that is left for meetings that are off, next to those that go on. */
const UNATTENDED_SHARE = 0.2;

export const HOURS_PER_DAY = 24;
/** The hour lines of a day, midnight at both ends included. */
export const GRID_HOURS = Array.from({ length: HOURS_PER_DAY + 1 }, (_, hour) => hour);

/**
 * Whether the part of an event on one day has a time there. An all-day event has none, and neither
 * has a day in the middle of an event that goes on for days.
 */
export function hasTimeOnDay(ev: Pick<CalendarEventItem, "isAllDay" | "durationMinutes">): boolean {
  return !ev.isAllDay && ev.durationMinutes < HOURS_PER_DAY * 60;
}

function findVisibleEnd(ev: Placeable): number {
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
function placeInColumns<T extends Placeable>(
  events: ReadonlyArray<T>,
  { from, share }: { readonly from: number; readonly share: number },
): Array<T> {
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

function placeCluster<T extends Placeable>(cluster: ReadonlyArray<T>): Array<T> {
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

/** Recomputes side-by-side overlap columns for the events and tasks of a single day. */
export function recomputeVisibleOverlapColumns<T extends Placeable>(
  dayEvents: ReadonlyArray<T>,
): Array<T> {
  const sorted = [...dayEvents].sort(
    (a, b) => a.startHour - b.startHour || b.durationMinutes - a.durationMinutes,
  );
  const clusters: Array<Array<T>> = [];
  let current: Array<T> = [];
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

/** The events of each day that is shown, and the hour to open those days at. */
export function partitionPeriodEvents(
  events: ReadonlyArray<CalendarEventItem>,
  colDateKeys: ReadonlySet<string>,
  useUtc: boolean,
) {
  const shown = events.filter(({ dateKey }) => colDateKeys.has(dateKey));
  return {
    timedByDate: Map.groupBy(shown, ({ dateKey }) => dateKey),
    openingHour: findOpeningHour(shown, useUtc),
  };
}
