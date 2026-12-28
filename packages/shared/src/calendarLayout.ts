import type { CalendarEventView } from "@airdust/contracts";

const DAY_MS = 86_400_000;

/** All-day events, and timed ones of a day or longer, belong in the all-day strip. */
export function isAllDayLike(
  event: Pick<CalendarEventView, "startAt" | "endAt" | "isAllDay">,
): boolean {
  return event.isAllDay || event.endAt - event.startAt >= DAY_MS;
}

/** A title as copies of an event in different calendars share it. */
export function toComparedTitle(title: string): string {
  return title.normalize("NFC").trim().replaceAll("’", "'").toLowerCase();
}

/** Whether two events are copies of one occurrence, in the same or in different calendars. */
export function isSameOccurrence(a: CalendarEventView, b: CalendarEventView): boolean {
  return a.icalUid === b.icalUid && a.occurrenceKey === b.occurrenceKey;
}

/**
 * Visually collapses duplicate `(icalUid, occurrenceKey)` copies across accounts while preserving
 * owners.
 */
export function dedupeCalendarEvents(
  events: ReadonlyArray<CalendarEventView>,
): Array<CalendarEventView> {
  const byKey = new Map<string, CalendarEventView>();
  for (const event of events) {
    const key = `${event.icalUid}\0${event.occurrenceKey}`;
    const existing = byKey.get(key);
    if (existing === undefined) {
      byKey.set(key, event);
      continue;
    }
    const mergedOwners = existing.owningAccounts.includes(event.accountId)
      ? existing.owningAccounts
      : [...existing.owningAccounts, event.accountId];
    const preferNext = existing.calendarId === "teams" && event.calendarId === "work";
    const [winner, other] = preferNext ? [event, existing] : [existing, event];
    byKey.set(key, {
      ...winner,
      owningAccounts: mergedOwners,
      joinUrl: winner.joinUrl ?? (other.isCancelled ? undefined : other.joinUrl),
      linkedThreadId: winner.linkedThreadId ?? existing.linkedThreadId ?? event.linkedThreadId,
    });
  }
  return [...byKey.values()];
}

function assignClusterColumns(cluster: Array<CalendarEventView>): Array<CalendarEventView> {
  const colEnds: Array<number> = [];
  const placed: Array<{ readonly event: CalendarEventView; readonly col: number }> = [];
  for (const event of cluster) {
    let col = 0;
    while (col < colEnds.length && (colEnds[col] ?? 0) > event.startAt) {
      col += 1;
    }
    colEnds[col] = event.endAt;
    placed.push({ event, col });
  }
  const totalCols = Math.max(1, colEnds.length);
  return placed.map(({ event, col }) => ({
    ...event,
    conflictColumn: col,
    conflictColumns: totalCols,
  }));
}

/** Computes exact arbitrary N-column conflict layout for a sorted list of calendar events. */
export function layoutCalendarDayEvents(
  events: ReadonlyArray<CalendarEventView>,
): Array<CalendarEventView> {
  const sorted = [...events].sort(
    (a, b) => a.startAt - b.startAt || b.endAt - b.startAt - (a.endAt - a.startAt),
  );
  const result: Array<CalendarEventView> = [];
  let cluster: Array<CalendarEventView> = [];
  let clusterEnd = -Infinity;

  for (const event of sorted) {
    if (isAllDayLike(event)) {
      result.push({ ...event, conflictColumn: 0, conflictColumns: 1 });
      continue;
    }
    if (cluster.length > 0 && event.startAt >= clusterEnd) {
      result.push(...assignClusterColumns(cluster));
      cluster = [];
      clusterEnd = -Infinity;
    }
    cluster.push(event);
    clusterEnd = Math.max(clusterEnd, event.endAt);
  }
  if (cluster.length > 0) {
    result.push(...assignClusterColumns(cluster));
  }
  return result;
}

/** Whether the event goes on and the reader has not declined it. One still to be sent does not yet. */
export function isAttended(
  ev: Pick<CalendarEventView, "isCancelled" | "isUnsent" | "rsvpStatus">,
): boolean {
  return !ev.isCancelled && ev.isUnsent !== true && ev.rsvpStatus !== "declined";
}

/** Finds all events strictly overlapping `[startAt, endAt)` (boundary touches do not overlap). */
export function findOverlappingEvents(
  target: { readonly id: string; readonly startAt: number; readonly endAt: number },
  candidates: ReadonlyArray<CalendarEventView>,
): Array<CalendarEventView> {
  return candidates.filter(
    (other) =>
      other.id !== target.id &&
      isAttended(other) &&
      !other.isAllDay &&
      other.startAt < target.endAt &&
      other.endAt > target.startAt,
  );
}

/** Finds the earliest open slot of `durationMinutes` within `[windowStartHour, windowEndHour]`. */
export function findOpenSlotHour(options: {
  readonly busy: ReadonlyArray<{ readonly startHour: number; readonly durationMinutes: number }>;
  readonly durationMinutes: number;
  readonly windowStartHour: number;
  readonly windowEndHour: number;
  readonly excludeHour?: number;
}): number | undefined {
  const stepHours = 0.25;
  const neededHours = options.durationMinutes / 60;
  for (
    let hour = options.windowStartHour;
    hour + neededHours <= options.windowEndHour;
    hour += stepHours
  ) {
    if (options.excludeHour !== undefined && Math.abs(hour - options.excludeHour) < 0.01) {
      continue;
    }
    const end = hour + neededHours;
    const collides = options.busy.some((block) => {
      const blockEnd = block.startHour + block.durationMinutes / 60;
      return block.startHour < end && blockEnd > hour;
    });
    if (!collides) {
      return hour;
    }
  }
  return undefined;
}
