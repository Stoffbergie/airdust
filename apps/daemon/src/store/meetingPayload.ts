import * as Schema from "effect/Schema";

import { MeetingAnswer, MeetingChangeInput, NewMeetingInput, RsvpStatus } from "@airdust/contracts";

/** Outbox rows that go to the calendar of a Teams account. */
export const MEETING_KINDS = {
  answer: "teams_meeting_answer",
  create: "teams_meeting_create",
  change: "teams_meeting_change",
  cancel: "teams_meeting_cancel",
} as const;

/** What Apple Calendar knew about the event, used to find the same one in Teams. */
export const MeetingTarget = Schema.Struct({
  eventId: Schema.String,
  /** The calendar it is in. Two people of this Mac can have the same invite in their own. */
  calendarAccountId: Schema.optional(Schema.String),
  icalUid: Schema.String,
  /** What its series is told apart by here, also when Teams would not know the id. */
  seriesUid: Schema.optional(Schema.String),
  title: Schema.String,
  startAt: Schema.Number,
  endAt: Schema.Number,
  isAllDay: Schema.Boolean,
  isRecurring: Schema.Boolean,
  organizerEmail: Schema.String,
  joinUrl: Schema.optional(Schema.String),
  changedAt: Schema.NullOr(Schema.Number),
  rsvpStatus: RsvpStatus,
  /** How Teams calls the event, known once it was found there. */
  objectId: Schema.optional(Schema.String),
});
export type MeetingTarget = typeof MeetingTarget.Type;

export const AnswerPayload = Schema.Struct({
  target: MeetingTarget,
  answer: MeetingAnswer,
  comment: Schema.String,
  proposed: Schema.optional(Schema.Struct({ startAt: Schema.Number, endAt: Schema.Number })),
  /** Whether it goes to every date of a series. */
  isForSeries: Schema.optional(Schema.Boolean),
});
export type AnswerPayload = typeof AnswerPayload.Type;

/** Starts the id of a new meeting that Apple Calendar does not know yet. */
export const NEW_MEETING_PREFIX = "teams-new-";

/** What Teams made so far, kept so that trying again never makes a second call or meeting. */
export const MadeMeeting = Schema.Struct({
  objectId: Schema.optional(Schema.String),
  icalUid: Schema.optional(Schema.String),
  joinUrl: Schema.optional(Schema.String),
});
export type MadeMeeting = typeof MadeMeeting.Type;

export const CreatePayload = Schema.Struct({
  target: Schema.Struct({ eventId: Schema.String }),
  meeting: NewMeetingInput,
  call: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  made: Schema.optional(MadeMeeting),
});
export type CreatePayload = typeof CreatePayload.Type;

export const ChangePayload = Schema.Struct({ target: MeetingTarget, change: MeetingChangeInput });
export type ChangePayload = typeof ChangePayload.Type;
export const isChange = Schema.is(ChangePayload);

/** Whether a payload gives an event another time. */
export const isMove = (payload: unknown): payload is ChangePayload =>
  isChange(payload) && (payload.change.startAt ?? payload.change.endAt) !== undefined;

export const CancelPayload = Schema.Struct({ target: MeetingTarget, comment: Schema.String });
export type CancelPayload = typeof CancelPayload.Type;

/** Apple Calendar marks an occurrence that differs from its series behind the id that Teams knows. */
const CHANGED_OCCURRENCE_MARK = "/RID=";

export function toSeriesUid(icalUid: string): string {
  return (icalUid.split(CHANGED_OCCURRENCE_MARK)[0] ?? icalUid).toLowerCase();
}

/** Older rows only have the id that Teams knows, which can be empty. */
export function readSeriesUid(target: Pick<MeetingTarget, "icalUid" | "seriesUid">): string {
  return target.seriesUid ?? toSeriesUid(target.icalUid);
}

export function isChangedOccurrence(icalUid: string): boolean {
  return icalUid.includes(CHANGED_OCCURRENCE_MARK);
}
