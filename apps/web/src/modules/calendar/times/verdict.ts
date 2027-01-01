import type { CalendarEventItem } from "../../../workspace/workspaceTypes.ts";
import { type EventSpan, toEventSpan } from "../views/calendarEventTimes.ts";
import { findBusyPeople, findOwnClash, listNearFree, type TimesToAvoid } from "./freeTimes.ts";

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
  const span = times.isAllDay ? toEventSpan(times, avoid.useUtc) : times;
  const clash = findOwnClash(span, avoid.own);
  const busyNames = findBusyPeople(span, avoid.people).map(({ name }) => name);
  if (clash === undefined && busyNames.length === 0) {
    return { kind: "free", busyNames, unknownNames };
  }
  const kind = clash === undefined ? "others" : "own";
  if (times.isAllDay) return { kind, clash, busyNames, unknownNames };
  const [freeStart] = listNearFree(times, freeAvoid, { count: 1, stepMinutes: 15 });
  return { kind, clash, busyNames, unknownNames, freeStart };
}

/** Keeps the name of an event in a calendar that is switched off out of a verdict. */
export function hideClashName(
  verdict: TimeVerdict | undefined,
  shown: ReadonlyArray<CalendarEventItem>,
): TimeVerdict | undefined {
  const clash = verdict?.clash;
  if (verdict?.kind !== "own" || clash === undefined) return verdict;
  if (shown.some(({ id }) => id === clash.id)) return verdict;
  return { ...verdict, clash: { ...clash, title: "Busy on a hidden calendar" } };
}

/** Joins first names the way a person would say them. */
export function sayNames(names: ReadonlyArray<string>): string {
  if (names.length > MANY_BUSY) return `${String(names.length)} people`;
  return names.join(" and ");
}
