import * as Schema from "effect/Schema";

import { NewCalendarRepeat } from "./calendar.ts";

/** What a person can say to an invite. */
export const MeetingAnswer = Schema.Literals(["accepted", "maybe", "declined"]);
export type MeetingAnswer = typeof MeetingAnswer.Type;

/** Someone who is invited to a meeting, or the room it is in. */
export const MeetingPerson = Schema.Struct({
  name: Schema.String,
  email: Schema.NonEmptyString,
  isRoom: Schema.optional(Schema.Boolean),
});
export type MeetingPerson = typeof MeetingPerson.Type;

/**
 * How far something sent to a meeting got. `uncertain` means that Teams did not say whether it took
 * it, `held` that it was kept back because sending was off.
 */
export const MeetingSendState = Schema.Literals([
  "waiting",
  "sending",
  "sent",
  "held",
  "failed",
  "uncertain",
]);
export type MeetingSendState = typeof MeetingSendState.Type;

/**
 * Why Teams did not take it. After `not_arrived` it was looked up and is not there. `refused`
 * covers everything Teams says no to without a reason. What is `waiting` while `offline` goes out
 * by itself once there is a connection.
 */
export const MeetingProblem = Schema.Literals([
  "offline",
  "signed_out",
  "rate_limited",
  "sending_off",
  "calendar_changes_off",
  "not_found",
  "not_arrived",
  "over",
  /** Something newer in the event would be overwritten, or other people are in it now. */
  "changed_since",
  /** The event is no longer in the calendar. */
  "gone",
  "not_organizer",
  "refused",
  /** Apple Calendar did not take it, so nobody was mailed. */
  "calendar",
  /** The calendar has it, but Apple Mail did not send it. */
  "mail",
  /** Its account or calendar was switched off, or the connection that wrote it lost its access. */
  "no_access",
]);
export type MeetingProblem = typeof MeetingProblem.Type;

/** The newest answer, invite, change or cancellation that was sent for an event. */
export const MeetingSendView = Schema.Struct({
  outboxId: Schema.String,
  kind: Schema.Literals(["answer", "create", "change", "cancel"]),
  state: MeetingSendState,
  problem: Schema.optional(MeetingProblem),
  answer: Schema.optional(MeetingAnswer),
  proposedStartAt: Schema.optional(Schema.Number),
  proposedEndAt: Schema.optional(Schema.Number),
  /** Whether an answer was for the whole series and not for this one time. */
  isForSeries: Schema.optional(Schema.Boolean),
  /** Whether people hear about it by mail instead of through Teams. */
  isByMail: Schema.optional(Schema.Boolean),
  /** Whether it only goes into the calendar, because nobody is invited. */
  isOnlyInCalendar: Schema.optional(Schema.Boolean),
});
export type MeetingSendView = typeof MeetingSendView.Type;

/** What can be done with an event through the account that tells the other people about it. */
export const MeetingView = Schema.Struct({
  teamsAccountId: Schema.optional(Schema.String),
  /** The mail account that invites people, for an event in a calendar without Teams. */
  mailAccountId: Schema.optional(Schema.String),
  canAnswer: Schema.Boolean,
  canChange: Schema.Boolean,
  /** Whether an answer without another time counts for every date of the series. */
  isAnswerForSeries: Schema.Boolean,
  /** Whether the calendar does not say what was answered. */
  isAnswerUnknown: Schema.Boolean,
  lastSend: Schema.optional(MeetingSendView),
});
export type MeetingView = typeof MeetingView.Type;

/** An answer to an invite, with another time when the person asks for one. */
export const MeetingAnswerInput = Schema.Struct({
  sendId: Schema.NonEmptyString,
  eventId: Schema.String,
  answer: MeetingAnswer,
  proposedStartAt: Schema.optional(Schema.Number),
  proposedEndAt: Schema.optional(Schema.Number),
  comment: Schema.optional(Schema.String),
});
export type MeetingAnswerInput = typeof MeetingAnswerInput.Type;

/**
 * A new meeting for the calendar of a Teams account, or for another calendar with invites by mail
 * from `mailAccountId`. Make one `sendId` when the form opens and keep it until the form closes, so
 * that pressing the button twice invites everyone once.
 */
export const NewMeetingInput = Schema.Struct({
  sendId: Schema.NonEmptyString,
  calendarAccountId: Schema.String,
  mailAccountId: Schema.optional(Schema.String),
  title: Schema.NonEmptyString,
  /** Midnight at the start of the first day when it is all day. */
  startAt: Schema.Number,
  /** The last second of the last day when it is all day, as in the rest of the calendar. */
  endAt: Schema.Number,
  isAllDay: Schema.Boolean,
  locationName: Schema.String,
  description: Schema.String,
  /** Minutes before the start, or null for no reminder. */
  reminderMinutes: Schema.NullOr(Schema.Number),
  repeats: Schema.optional(NewCalendarRepeat),
  people: Schema.Array(MeetingPerson),
  withCall: Schema.Boolean,
  /** An older local-only event that this meeting replaces once Teams confirms it. */
  replacesEventId: Schema.optional(Schema.String),
});
export type NewMeetingInput = typeof NewMeetingInput.Type;

/** A change to a meeting. A field left out stays as it is. Whole days are written as in a new one. */
export const MeetingChangeInput = Schema.Struct({
  sendId: Schema.NonEmptyString,
  eventId: Schema.String,
  title: Schema.optional(Schema.NonEmptyString),
  startAt: Schema.optional(Schema.Number),
  endAt: Schema.optional(Schema.Number),
  isAllDay: Schema.optional(Schema.Boolean),
  locationName: Schema.optional(Schema.String),
  description: Schema.optional(Schema.String),
  reminderMinutes: Schema.optional(Schema.NullOr(Schema.Number)),
  /** Everyone who is invited from now on. The organiser stays, and so do rooms not released. */
  people: Schema.optional(Schema.Array(MeetingPerson)),
  /** The addresses of rooms it no longer needs, so that others can book them. */
  releasedRooms: Schema.optional(Schema.Array(Schema.NonEmptyString)),
  /** Who mails the people, when nobody was invited to this event before. */
  mailAccountId: Schema.optional(Schema.String),
});
export type MeetingChangeInput = typeof MeetingChangeInput.Type;

/** Calls a meeting off for everyone. */
export const MeetingCancelInput = Schema.Struct({
  sendId: Schema.NonEmptyString,
  eventId: Schema.String,
  comment: Schema.optional(Schema.String),
});
export type MeetingCancelInput = typeof MeetingCancelInput.Type;

/** A calendar whose meetings go through a Teams account. */
export const MeetingCalendarView = Schema.Struct({
  calendarAccountId: Schema.String,
  teamsAccountId: Schema.String,
  address: Schema.String,
  /** Whether people can be invited to a meeting that repeats. */
  canRepeat: Schema.Boolean,
});
export type MeetingCalendarView = typeof MeetingCalendarView.Type;

/** A calendar without Teams, whose people are invited by mail. */
export const MailCalendarView = Schema.Struct({
  calendarAccountId: Schema.String,
  /** The mail account that sends. With several to choose from only the one used last. */
  mailAccountId: Schema.String,
  address: Schema.String,
  /** The accounts to choose from when the calendar has none of its own, and otherwise none. */
  choices: Schema.Array(Schema.Struct({ mailAccountId: Schema.String, address: Schema.String })),
});
export type MailCalendarView = typeof MailCalendarView.Type;

/** Something in the calendar of someone else. Only its times are shared. */
export const BusyEvent = Schema.Struct({
  startAt: Schema.Number,
  endAt: Schema.Number,
  status: Schema.Literals(["busy", "maybe", "away"]),
  /** What it is called, when the user is in it too. */
  title: Schema.optional(Schema.String),
});
export type BusyEvent = typeof BusyEvent.Type;

/** A part of a day that is taken without a break, with the events that take it. */
export const BusyStretch = Schema.Struct({
  startAt: Schema.Number,
  endAt: Schema.Number,
  events: Schema.Array(BusyEvent),
});
export type BusyStretch = typeof BusyStretch.Type;

/** When someone is busy, as Teams told it. Nothing is known when `isKnown` is false. */
export const BusyTimesView = Schema.Struct({
  email: Schema.String,
  isKnown: Schema.Boolean,
  busy: Schema.Array(BusyEvent),
});
export type BusyTimesView = typeof BusyTimesView.Type;
