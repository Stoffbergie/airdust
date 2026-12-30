import * as Schema from "effect/Schema";

import { SourceKind } from "./accounts.ts";
import { EventClashView } from "./clash.ts";
import { AvatarTint, RsvpStatus } from "./inbox.ts";
import { MeetingAskRoute, MeetingAskView } from "./meetingAsk.ts";

/** Visual calendar source bucket preserving authentic Apple Calendar palette roles. */
export const CalendarTone = Schema.Literals(["work", "personal", "teams"]);
export type CalendarTone = typeof CalendarTone.Type;

/** How a new event can be made to repeat. */
export const NewCalendarRepeat = Schema.Literals(["weekly", "biweekly", "monthly"]);
export type NewCalendarRepeat = typeof NewCalendarRepeat.Type;

/** How an event repeats. `other` is a pattern Airdust can show but not describe. */
export const CalendarRepeat = Schema.Literals([
  "daily",
  "weekly",
  "biweekly",
  "monthly",
  "yearly",
  "other",
]);
export type CalendarRepeat = typeof CalendarRepeat.Type;

/** Attendee chip shown on invites and calendar detail drawers. */
export const CalendarAttendeeView = Schema.Struct({
  name: Schema.String,
  email: Schema.String,
  initials: Schema.String,
  tint: AvatarTint,
  avatarUrl: Schema.optional(Schema.String),
  role: Schema.optional(Schema.String),
  responseStatus: RsvpStatus,
});
export type CalendarAttendeeView = typeof CalendarAttendeeView.Type;

/** Unified calendar event returned by the Two-Tier B-Tree projection after visual dedup. */
export const CalendarEventView = Schema.Struct({
  id: Schema.String,
  accountId: Schema.String,
  calendarId: CalendarTone,
  calendarLabel: Schema.String,
  providerEventId: Schema.String,
  occurrenceKey: Schema.String,
  icalUid: Schema.String,
  owningAccounts: Schema.Array(Schema.String),
  title: Schema.String,
  timeRange: Schema.String,
  detail: Schema.String,
  description: Schema.String,
  dayOfMonth: Schema.Number,
  dateKey: Schema.String,
  dayLabel: Schema.String,
  startAt: Schema.Number,
  endAt: Schema.Number,
  startHour: Schema.Number,
  durationMinutes: Schema.Number,
  isAllDay: Schema.Boolean,
  isRecurring: Schema.Boolean,
  isCancelled: Schema.Boolean,
  canEdit: Schema.Boolean,
  onlyInAirdust: Schema.Boolean,
  /** A new meeting that Teams has not taken yet, so nobody was invited. */
  isUnsent: Schema.optional(Schema.Boolean),
  past: Schema.Boolean,
  pending: Schema.Boolean,
  rsvpStatus: RsvpStatus,
  proposedSlotLabel: Schema.optional(Schema.String),
  inviteId: Schema.optional(Schema.String),
  organizerName: Schema.optional(Schema.String),
  organizerEmail: Schema.optional(Schema.String),
  locationName: Schema.optional(Schema.String),
  locationAddress: Schema.optional(Schema.String),
  joinUrl: Schema.optional(Schema.String),
  linkedThreadId: Schema.optional(Schema.String),
  /** Minutes before the start. Negative when it comes after it, on an all-day event. */
  reminderMinutes: Schema.optional(Schema.Number),
  repeats: Schema.optional(CalendarRepeat),
  /** When the event was last changed in its calendar. */
  changedAt: Schema.optional(Schema.Number),
  rsvpCapability: Schema.Literals(["teams_native", "imip_reply", "calendar_handoff", "none"]),
  conflictColumn: Schema.Number,
  conflictColumns: Schema.Number,
  overlapSummary: Schema.optional(Schema.String),
  attendees: Schema.Array(CalendarAttendeeView),
});
export type CalendarEventView = typeof CalendarEventView.Type;

/** A meeting with a call that is planned for now, starts within minutes, or goes on past its end. */
export const MeetingNowView = Schema.Struct({
  eventId: Schema.String,
  title: Schema.String,
  startAt: Schema.Number,
  endAt: Schema.Number,
  joinUrl: Schema.String,
  /** When the call started while it is on, or when it ended. Empty before, left out when unknown. */
  call: Schema.optional(
    Schema.Struct({
      startedAt: Schema.optional(Schema.Number),
      endedAt: Schema.optional(Schema.Number),
    }),
  ),
});
export type MeetingNowView = typeof MeetingNowView.Type;

/** Somewhere an earlier event took place, offered when choosing a place. */
export const CalendarPlaceView = Schema.Struct({
  name: Schema.String,
  address: Schema.optional(Schema.String),
  isRoom: Schema.Boolean,
  /** The address a room is invited with. */
  email: Schema.optional(Schema.String),
  timesUsed: Schema.Number,
});
export type CalendarPlaceView = typeof CalendarPlaceView.Type;

/** The places Apple Maps knows for some words. Not `ok` when it did not answer. */
export const PlaceSearchAnswer = Schema.Struct({
  ok: Schema.Boolean,
  places: Schema.Array(
    Schema.Struct({ name: Schema.String, address: Schema.optional(Schema.String) }),
  ),
});
export type PlaceSearchAnswer = typeof PlaceSearchAnswer.Type;

/** A mail, chat, note, reminder or file kept with an event. Only Airdust knows it belongs there. */
export const CalendarAttachedItem = Schema.Struct({
  kind: Schema.Literals(["mail", "channel", "note", "reminder", "attachment"]),
  source: SourceKind,
  accountId: Schema.String,
  title: Schema.NonEmptyString,
  author: Schema.optional(Schema.String),
  targetSection: Schema.Literals(["inbox", "chats"]),
  targetId: Schema.NonEmptyString,
  channelId: Schema.optional(Schema.String),
  threadParentId: Schema.optional(Schema.String),
  /** Which file it is, as one message can have more files with the same name. */
  attachmentId: Schema.optional(Schema.String),
  /** The time in the message that the event was made from, such as `2026-12-09 17:00`. */
  saidTime: Schema.optional(Schema.String),
});
export type CalendarAttachedItem = typeof CalendarAttachedItem.Type;

/** An event that was made from a message of a conversation. */
export const MessageEventView = Schema.Struct({
  messageId: Schema.String,
  saidTime: Schema.optional(Schema.String),
  eventId: Schema.String,
  startAt: Schema.Number,
});
export type MessageEventView = typeof MessageEventView.Type;

/** Dynamic RSVP Horizon Strip payload computed from live cross-calendar intervals. */
export const RsvpHorizonView = Schema.Struct({
  inviteId: Schema.String,
  eventId: Schema.String,
  title: Schema.String,
  subtitle: Schema.String,
  startAt: Schema.Number,
  endAt: Schema.Number,
  isAllDay: Schema.Boolean,
  timeRange: Schema.String,
  description: Schema.String,
  rsvpStatus: RsvpStatus,
  rsvpCapability: Schema.Literals(["teams_native", "imip_reply", "calendar_handoff", "none"]),
  /** The time the reader proposed, which stays the same when the free time changes. */
  proposedSlotLabel: Schema.optional(Schema.String),
  organizerName: Schema.optional(Schema.String),
  organizerEmail: Schema.optional(Schema.String),
  joinUrl: Schema.optional(Schema.String),
  linkedThreadId: Schema.optional(Schema.String),
  windowStartHour: Schema.Number,
  windowEndHour: Schema.Number,
  /** The first event this one runs into, also when the reader is not going. */
  clash: Schema.optional(EventClashView),
  suggestedSlot: Schema.optional(
    Schema.Struct({
      startHour: Schema.Number,
      durationMinutes: Schema.Number,
      label: Schema.String,
    }),
  ),
  laneBlocks: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      title: Schema.String,
      accountId: Schema.String,
      startHour: Schema.Number,
      durationMinutes: Schema.Number,
      calendarId: CalendarTone,
      owningAccounts: Schema.Array(Schema.String),
      isTarget: Schema.Boolean,
      /** Which row of how many it has, when events next to it run at the same time. */
      row: Schema.Number,
      rowCount: Schema.Number,
    }),
  ),
  attendees: Schema.Array(CalendarAttendeeView),
  /** How the reader can ask the organiser for another time. Not set when there is no safe way. */
  askRoute: Schema.optional(MeetingAskRoute),
  ask: Schema.optional(MeetingAskView),
});
export type RsvpHorizonView = typeof RsvpHorizonView.Type;

/** Calendar event create or edit. When editing, a field left out stays as it is. */
export const CalendarEventMutationInput = Schema.Struct({
  id: Schema.optional(Schema.String),
  accountId: Schema.optional(Schema.String),
  title: Schema.optional(Schema.NonEmptyString),
  startAt: Schema.optional(Schema.Number),
  endAt: Schema.optional(Schema.Number),
  isAllDay: Schema.optional(Schema.Boolean),
  locationName: Schema.optional(Schema.String),
  /** Minutes before the start, or null for no reminder. */
  reminderMinutes: Schema.optional(Schema.NullOr(Schema.Number)),
  repeats: Schema.optional(NewCalendarRepeat),
  description: Schema.optional(Schema.String),
});
export type CalendarEventMutationInput = typeof CalendarEventMutationInput.Type;
