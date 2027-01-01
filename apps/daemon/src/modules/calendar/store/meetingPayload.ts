import * as Schema from "effect/Schema";

import {
  MeetingAnswer,
  MeetingChangeInput,
  MeetingPerson,
  NewMeetingInput,
  RsvpStatus,
} from "@airdust/contracts";

import { DAY_MS } from "../../../store/queryRows.ts";

/** A whole day ends at midnight or in the second before it, depending on who wrote it down. */
export const END_OF_DAY_MARGIN_MS = 2000;

/** Teams took it, but Apple Calendar can take a while to hear about it. */
export const CATCH_UP_MS = 2 * DAY_MS;

/** Outbox rows that go to the calendar of a Teams account. */
export const MEETING_KINDS = {
  answer: "teams_meeting_answer",
  create: "teams_meeting_create",
  change: "teams_meeting_change",
  cancel: "teams_meeting_cancel",
} as const;

/** Outbox rows that go to Apple Calendar first and then tell the people by mail. */
export const MAIL_MEETING_KINDS = {
  create: "mail_meeting_create",
  change: "mail_meeting_change",
  cancel: "mail_meeting_cancel",
  /** Tells people who were taken off that it is off for them. */
  removal: "mail_meeting_removal",
} as const;

/** An outbox row that only adds an event to Apple Calendar, because nobody is invited to it. */
export const CALENDAR_EVENT_KIND = "calendar_event_create";

/** An outbox row that only changes an event in Apple Calendar, because nobody else is in it. */
export const CALENDAR_CHANGE_KIND = "calendar_event_change";

/** An outbox row that answers an invite in Apple Calendar, which tells the organiser itself. */
export const CALENDAR_ANSWER_KIND = "calendar_event_answer";

/** The kinds that end in Apple Calendar, with nobody for Airdust to tell. */
export const isOnlyForCalendar = (kind: string): boolean =>
  [CALENDAR_EVENT_KIND, CALENDAR_CHANGE_KIND, CALENDAR_ANSWER_KIND].includes(kind);

/** The kinds of outbox rows that make a new event. */
export const NEW_EVENT_KINDS: ReadonlyArray<string> = [
  MEETING_KINDS.create,
  MAIL_MEETING_KINDS.create,
  CALENDAR_EVENT_KIND,
];

/** The same kinds for in SQL. */
export const NEW_EVENT_KINDS_SQL = `'${NEW_EVENT_KINDS.join("', '")}'`;

/** The kinds that the event of a draft can become. */
export const DRAFT_EVENT_KINDS: ReadonlyArray<string> = [...NEW_EVENT_KINDS, CALENDAR_CHANGE_KIND];

/** The same kinds for in SQL. */
export const DRAFT_EVENT_KINDS_SQL = `'${DRAFT_EVENT_KINDS.join("', '")}'`;

/** SQL for every row of the outbox about an event, through Teams, by mail or for nobody else. */
export const IS_MEETING_SQL = `(kind LIKE 'teams_meeting_%' OR kind LIKE 'mail_meeting_%'
  OR kind IN ('${CALENDAR_EVENT_KIND}', '${CALENDAR_CHANGE_KIND}', '${CALENDAR_ANSWER_KIND}'))`;

export const isMailMeeting = (kind: string) => kind.startsWith("mail_meeting_");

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
  /** Whether nobody else was invited to it. */
  isAlone: Schema.optional(Schema.Boolean),
  changedAt: Schema.NullOr(Schema.Number),
  rsvpStatus: RsvpStatus,
  /** How Teams calls the event, known once it was found there. */
  objectId: Schema.optional(Schema.String),
  /** How Teams called the event, or its whole series, when Airdust made it. */
  madeId: Schema.optional(Schema.String),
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
export const isAnswer = Schema.is(AnswerPayload);

/** Starts the id of a new meeting that Apple Calendar does not know yet. */
export const NEW_MEETING_PREFIX = "teams-new-";

/** What Teams made so far, kept so that trying again never makes a second call or meeting. */
export const MadeMeeting = Schema.Struct({
  objectId: Schema.optional(Schema.String),
  icalUid: Schema.optional(Schema.String),
  joinUrl: Schema.optional(Schema.String),
});
export type MadeMeeting = typeof MadeMeeting.Type;

/** An event as the people in it get to see it. */
export const MeetingContent = Schema.Struct({
  title: Schema.String,
  startAt: Schema.Number,
  endAt: Schema.Number,
  isAllDay: Schema.Boolean,
  locationName: Schema.String,
  description: Schema.String,
});
export type MeetingContent = typeof MeetingContent.Type;

/** The mail that tells people about an event, kept once it is written. */
export const MeetingMail = Schema.Struct({
  method: Schema.Literals(["REQUEST", "CANCEL"]),
  inviteUid: Schema.String,
  /** The event in the calendar it is about. */
  eventUid: Schema.String,
  calendarAccountId: Schema.String,
  sequence: Schema.Number,
  timeSequence: Schema.Number,
  /** Who it goes to. The others know this already. */
  to: Schema.Array(Schema.String),
  /** Everyone who is invited from now on. */
  people: Schema.Array(MeetingPerson),
  /** People it is off for from now on, who are told in a mail of their own. */
  removed: Schema.Array(MeetingPerson),
  content: MeetingContent,
  comment: Schema.String,
  /** Whether nobody it goes to heard of the event before. */
  isFirst: Schema.Boolean,
});
export type MeetingMail = typeof MeetingMail.Type;

export const CreatePayload = Schema.Struct({
  target: Schema.Struct({ eventId: Schema.String }),
  meeting: NewMeetingInput,
  call: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  made: Schema.optional(MadeMeeting),
  /** Events that were in the calendar before this one and look the same. */
  lookalikeIds: Schema.optional(Schema.Array(Schema.String)),
  mail: Schema.optional(MeetingMail),
});
export type CreatePayload = typeof CreatePayload.Type;

/** What a draft can change in an event, as it was when somebody looked at it. */
export const SeenEvent = Schema.Struct({
  eventId: Schema.String,
  title: Schema.String,
  notes: Schema.String,
  startAt: Schema.Number,
  endAt: Schema.Number,
  isAllDay: Schema.Boolean,
  locationName: Schema.String,
});
export type SeenEvent = typeof SeenEvent.Type;

export const ChangePayload = Schema.Struct({
  target: MeetingTarget,
  change: MeetingChangeInput,
  /** The event when a change to it was approved, so that nothing newer is overwritten. */
  seen: Schema.optional(SeenEvent),
  /** Everyone who is invited after the change, for a mail about it. */
  people: Schema.optional(Schema.Array(MeetingPerson)),
  /** Whether the calendar has the change. */
  isSaved: Schema.optional(Schema.Boolean),
  mail: Schema.optional(MeetingMail),
});
export type ChangePayload = typeof ChangePayload.Type;
export const isChange = Schema.is(ChangePayload);

/** Whether a payload gives an event another time. */
export const isMove = (payload: unknown): payload is ChangePayload =>
  isChange(payload) && (payload.change.startAt ?? payload.change.endAt) !== undefined;

export const CancelPayload = Schema.Struct({
  target: MeetingTarget,
  comment: Schema.String,
  mail: Schema.optional(MeetingMail),
});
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

const APPLE_UID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Whether Apple Calendar made up the id, as it does for all events of an Exchange account. */
export const isAppleUid = (icalUid: string) => APPLE_UID_RE.test(toSeriesUid(icalUid));

export function isChangedOccurrence(icalUid: string): boolean {
  return icalUid.includes(CHANGED_OCCURRENCE_MARK);
}
