import type { NewMeetingInput } from "@airdust/contracts";

import type { StoreDb } from "../../../store/StoreDb.ts";
import { stageNewMeeting } from "../../calendar/store/MeetingMutations.ts";
import { CALENDAR_EVENT_KIND, NEW_MEETING_PREFIX } from "../../calendar/store/meetingPayload.ts";
import { queryMeetingCalendars } from "../../calendar/store/MeetingQueries.ts";
import { queue, type QueuedMeeting } from "../../calendar/store/meetingQueue.ts";
import { stageNewMailMeeting } from "./stageMailMeeting.ts";

/** Queues an event for people. Teams invites them when the calendar is its own, and else a mail. */
export function stageInvite(store: StoreDb, input: NewMeetingInput): QueuedMeeting {
  const isTeams = queryMeetingCalendars(store.db).some(
    ({ calendarAccountId }) => calendarAccountId === input.calendarAccountId,
  );
  return isTeams ? stageNewMeeting(store, input) : stageNewMailMeeting(store, input);
}

/** Queues an event with everything it needs, which is only the calendar when nobody is invited. */
export function stageNewEvent(store: StoreDb, input: NewMeetingInput): QueuedMeeting {
  if (input.people.length > 0 || input.withCall) return stageInvite(store, input);
  const eventId = `${NEW_MEETING_PREFIX}${input.sendId}`;
  return queue(store, {
    sendId: input.sendId,
    senderId: input.calendarAccountId,
    kind: CALENDAR_EVENT_KIND,
    summary: `Add ${input.title}`,
    eventId,
    payload: { target: { eventId }, meeting: input },
  });
}
