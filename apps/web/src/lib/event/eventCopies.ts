import { isAttended } from "@airdust/shared/calendarLayout";
import { findVideoCallUrl, unwrapLink } from "@airdust/shared/calendarLinks";

import type { CalendarEventItem } from "../workspaceTypes.ts";

type Events = ReadonlyArray<CalendarEventItem>;

/**
 * What an event is called and when it is. Another calendar can have its own id for the same one. An
 * event without a title is like no other.
 */
function toScheduleKey({ id, title, startAt, endAt, isAllDay }: CalendarEventItem): string {
  const name = title.trim().replaceAll("’", "'").toLowerCase() || id;
  return `${String(isAllDay)} ${String(startAt)} ${String(endAt)} ${name}`;
}

function readCall(event: CalendarEventItem): string | undefined {
  const link = findVideoCallUrl({ ...event, isCancelled: false });
  return link === undefined ? undefined : unwrapLink(link);
}

/** Events with a call of their own are not copies. One without a call goes with the first call. */
function splitByCall(events: Events): ReadonlyArray<Events> {
  if (events.length === 1) return [events];
  const [firstCall] = events
    .map(readCall)
    .filter((call) => call !== undefined)
    .toSorted();
  return [...Map.groupBy(events, (event) => readCall(event) ?? firstCall).values()];
}

/** Puts the better copy to show first. The reasons are in order of importance. */
function sortCopies(copies: Events, openEventId: string | undefined): Events {
  const reasonsToShow: ReadonlyArray<(event: CalendarEventItem) => boolean> = [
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
export function foldCopies(events: Events, openEventId?: string): Events {
  const groups = Map.groupBy(events, (event) => `${event.dateKey} ${toScheduleKey(event)}`);
  return [...groups.values()]
    .flatMap(splitByCall)
    .flatMap((copies) => sortCopies(copies, openEventId).slice(0, 1));
}

/** Whether two are one event, which calendars can share by its id. */
export function isSameEvent(event: CalendarEventItem, other: CalendarEventItem): boolean {
  if (other.id === event.id) return true;
  return (
    event.icalUid !== "" &&
    other.icalUid === event.icalUid &&
    other.startAt === event.startAt &&
    other.endAt === event.endAt
  );
}

/** Leaves out an event and its copies, but not one with another call. */
export function omitEvent(events: Events, event: CalendarEventItem | undefined): Events {
  if (event === undefined) return events;
  const scheduleKey = toScheduleKey(event);
  const call = readCall(event);
  const isCopy = (other: CalendarEventItem) => {
    if (toScheduleKey(other) !== scheduleKey) return false;
    const otherCall = readCall(other);
    return call === undefined || otherCall === undefined || otherCall === call;
  };
  return events.filter((other) => !isSameEvent(event, other) && !isCopy(other));
}
