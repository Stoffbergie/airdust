import * as Schema from "effect/Schema";

import { nameMailbox } from "@airdust/shared/mail/automaticMail";

import {
  CALENDAR_CHANGE_KIND,
  CreatePayload,
  isChange,
} from "../../calendar/store/meetingPayload.ts";
import { readNewEventProblem } from "../../calendar/store/MeetingQueries.ts";
import { describeOwnWhen } from "../calendar/mailMeetingText.ts";
import { readUnsentReason } from "../waitReasons.ts";

const isCreate = Schema.is(CreatePayload);

/** Describes a change to an event, the way the event is after it. */
function describeChange(
  row: Parameters<typeof readNewEventProblem>[0],
  payload: Record<string, unknown>,
) {
  if (!isChange(payload)) return undefined;
  const { target, change } = payload;
  const isMade = payload["made"] !== undefined;
  const { startAt = target.startAt, endAt = target.endAt, isAllDay = target.isAllDay } = change;
  return {
    kind: "event",
    source: "calendar",
    reason: row.state === "pending_undo" ? readUnsentReason(row) : readNewEventProblem(row, isMade),
    isInCalendar: isMade,
    isEventChange: true,
    title: change.title ?? target.title,
    text: [describeOwnWhen({ startAt, endAt, isAllDay }), change.locationName, change.description]
      .filter(Boolean)
      .join("\n"),
    people: [],
    fileNames: [],
    inboxId: undefined,
  } as const;
}

/** Describes a new event in the outbox, with the words the person reads it in. */
export function describeOutboxEvent(
  row: Parameters<typeof readNewEventProblem>[0],
  payload: Record<string, unknown>,
) {
  if (row.kind === CALENDAR_CHANGE_KIND) return describeChange(row, payload);
  if (!isCreate(payload)) return undefined;
  const { meeting, made } = payload;
  const isMade = made !== undefined;
  return {
    kind: "event",
    source: "calendar",
    reason: row.state === "pending_undo" ? readUnsentReason(row) : readNewEventProblem(row, isMade),
    isInCalendar: isMade,
    title: meeting.title,
    text: [describeOwnWhen(meeting), meeting.locationName, meeting.description]
      .filter(Boolean)
      .join("\n"),
    people: meeting.people.map(({ name, email }) => ({
      name: nameMailbox(name, email),
      address: email,
    })),
    fileNames: [],
    inboxId: undefined,
  } as const;
}
