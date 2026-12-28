import type { CalendarEventView } from "@airdust/contracts";

import { isAttended, toComparedTitle } from "./calendarLayout.ts";
import { findVideoCallUrl, unwrapLink } from "./calendarLinks.ts";

/** What tells whether an event is a copy of another, and which of them is the better one to show. */
export type ComparedEvent = Pick<
  CalendarEventView,
  | "id"
  | "title"
  | "startAt"
  | "endAt"
  | "isAllDay"
  | "isCancelled"
  | "isUnsent"
  | "rsvpStatus"
  | "rsvpCapability"
  | "canEdit"
  | "joinUrl"
  | "locationName"
  | "description"
> & {
  /** Events with another one are not copies, as on another day. */
  readonly dateKey?: string;
};

/**
 * What an event is called and when it is. Another calendar can have its own id for the same one. An
 * event without a title is like no other.
 */
export function toScheduleKey({ id, title, startAt, endAt, isAllDay }: ComparedEvent): string {
  const name = toComparedTitle(title) || id;
  return `${String(isAllDay)} ${String(startAt)} ${String(endAt)} ${name}`;
}

/** The call of an event, as its copies share it. */
export function readCall(event: ComparedEvent): string | undefined {
  const link = findVideoCallUrl({ ...event, isCancelled: false });
  return link === undefined ? undefined : unwrapLink(link);
}

/** Events with a call of their own are not copies. One without a call goes with the first call. */
function splitByCall<Event extends ComparedEvent>(
  events: ReadonlyArray<Event>,
): ReadonlyArray<ReadonlyArray<Event>> {
  if (events.length === 1) return [events];
  const [firstCall] = events
    .map(readCall)
    .filter((call) => call !== undefined)
    .toSorted();
  return [...Map.groupBy(events, (event) => readCall(event) ?? firstCall).values()];
}

/** Puts the better copy to show first. The reasons are in order of importance. */
export function sortCopies<Event extends ComparedEvent>(
  copies: ReadonlyArray<Event>,
  openEventId?: string,
): ReadonlyArray<Event> {
  const reasonsToShow: ReadonlyArray<(event: ComparedEvent) => boolean> = [
    isAttended,
    (event) => event.id === openEventId,
    (event) => readCall(event) !== undefined,
    (event) => event.rsvpCapability !== "none",
    (event) => event.canEdit,
  ];
  return copies.toSorted((a, b) => {
    const reason = reasonsToShow.find((isBetter) => isBetter(a) !== isBetter(b));
    if (reason === undefined) return a.id.localeCompare(b.id);
    return reason(a) ? -1 : 1;
  });
}

/**
 * Shows an event once when it is on a day more than once, with the same title at the same time. The
 * copy that is open shows before the others, unless only another one still goes on.
 */
export function foldCopies<Event extends ComparedEvent>(
  events: ReadonlyArray<Event>,
  openEventId?: string,
): ReadonlyArray<Event> {
  const groups = Map.groupBy(events, (event) => `${event.dateKey ?? ""} ${toScheduleKey(event)}`);
  return [...groups.values()]
    .flatMap(splitByCall)
    .flatMap((copies) => sortCopies(copies, openEventId).slice(0, 1));
}
