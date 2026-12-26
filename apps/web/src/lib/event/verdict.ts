import type { EventSpan } from "../calendarEventTimes.ts";
import type { CalendarEventItem } from "../workspaceTypes.ts";
import { findBusyPeople, findNearestFree, findOwnClash, type TimesToAvoid } from "./freeTimes.ts";

const MANY_BUSY = 2;

/** Whether the chosen time suits everyone, and the nearest time that does when it does not. */
export interface TimeVerdict {
  readonly kind: "free" | "own" | "others";
  /** The event of the reader that is in the way. */
  readonly clash?: CalendarEventItem | undefined;
  readonly busyNames: ReadonlyArray<string>;
  /** People whose times are not shared. */
  readonly unknownNames: ReadonlyArray<string>;
  readonly freeStart?: number | undefined;
}

export function judgeTime(
  times: EventSpan,
  avoid: TimesToAvoid,
  freeAvoid: TimesToAvoid = avoid,
): TimeVerdict {
  const unknownNames = avoid.people.filter(({ isKnown }) => !isKnown).map(({ name }) => name);
  if (times.isAllDay) return { kind: "free", busyNames: [], unknownNames };
  const clash = findOwnClash(times, avoid.own);
  const busyNames = findBusyPeople(times, avoid.people).map(({ name }) => name);
  if (clash === undefined && busyNames.length === 0)
    return { kind: "free", busyNames, unknownNames };
  const kind = clash === undefined ? "others" : "own";
  return { kind, clash, busyNames, unknownNames, freeStart: findNearestFree(times, freeAvoid) };
}

/** Joins first names the way a person would say them. */
export function sayNames(names: ReadonlyArray<string>): string {
  if (names.length > MANY_BUSY) return `${String(names.length)} people`;
  return names.join(" and ");
}
