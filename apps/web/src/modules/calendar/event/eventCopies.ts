import { readCall, toScheduleKey } from "@airdust/shared/calendar/eventCopies";

import type { CalendarEventItem } from "../../../workspace/workspaceTypes.ts";

type Events = ReadonlyArray<CalendarEventItem>;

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
