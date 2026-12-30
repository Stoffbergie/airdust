import * as Schema from "effect/Schema";

import { nameMailbox } from "@airdust/shared/automaticMail";

import { describeOwnWhen } from "../outbox/mailMeetingText.ts";
import { readUnsentReason } from "../outbox/waitReasons.ts";
import { CreatePayload } from "./meetingPayload.ts";
import { readNewEventProblem } from "./MeetingQueries.ts";

const isCreate = Schema.is(CreatePayload);

/** Describes a new event in the outbox, with the words the person reads it in. */
export function describeOutboxEvent(
  row: Parameters<typeof readNewEventProblem>[0],
  payload: Record<string, unknown>,
) {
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
