import type { CalendarEventItem } from "./workspaceTypes.ts";

/** Computes the clamped `[startHour, endHour]` timeline bounds covering all timed events. */
export function computeCalendarHourRange(timedEvents: ReadonlyArray<CalendarEventItem>): {
  readonly startHour: number;
  readonly endHour: number;
} {
  let minEvHour = 8;
  let maxEvHour = 17;
  for (const ev of timedEvents) {
    minEvHour = Math.min(minEvHour, Math.floor(ev.startHour));
    maxEvHour = Math.max(maxEvHour, Math.ceil(ev.startHour + ev.durationMinutes / 60));
  }
  return {
    startHour: Math.max(0, Math.min(8, minEvHour)),
    endHour: Math.min(23, Math.max(17, maxEvHour)),
  };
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
    const end = ev.startHour + ev.durationMinutes / 60;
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

  const out: Array<CalendarEventItem> = [];
  for (const cluster of clusters) {
    const colEnds: Array<number> = [];
    const assigned: Array<{ readonly ev: CalendarEventItem; readonly col: number }> = [];
    for (const ev of cluster) {
      let col = colEnds.findIndex((end) => end <= ev.startHour);
      if (col === -1) {
        col = colEnds.length;
        colEnds.push(ev.startHour + ev.durationMinutes / 60);
      } else {
        colEnds[col] = ev.startHour + ev.durationMinutes / 60;
      }
      assigned.push({ ev, col });
    }
    const cols = Math.max(1, colEnds.length);
    for (const entry of assigned) {
      out.push({
        ...entry.ev,
        conflictColumn: entry.col,
        conflictColumns: cols,
      });
    }
  }
  return out;
}

/** Partitions calendar events across visible period date keys into all-day vs timed buckets. */
export function partitionPeriodEvents(
  events: ReadonlyArray<CalendarEventItem>,
  colDateKeys: ReadonlySet<string>,
) {
  const allDayByDate = new Map<string, Array<CalendarEventItem>>();
  const timedByDate = new Map<string, Array<CalendarEventItem>>();
  const allTimed: Array<CalendarEventItem> = [];
  let hasAllDay = false;

  for (const ev of events) {
    if (!colDateKeys.has(ev.dateKey)) continue;
    if (ev.isAllDay) {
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

  const { startHour, endHour } = computeCalendarHourRange(allTimed);
  return { allDayByDate, timedByDate, hasAllDay, startHour, endHour };
}
