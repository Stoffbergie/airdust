import * as Schema from "effect/Schema";

export const NonEmptyString = Schema.Trim.check(Schema.isMinLength(1));
export type NonEmptyString = typeof NonEmptyString.Type;

export const TenantId = Schema.String.check(Schema.isMinLength(1));
export type TenantId = typeof TenantId.Type;

export const ConversationId = Schema.String.check(Schema.isMinLength(1));
export type ConversationId = typeof ConversationId.Type;

export const MessageId = Schema.String.check(Schema.isMinLength(1));
export type MessageId = typeof MessageId.Type;

export const TeamId = Schema.String.check(Schema.isMinLength(1));
export type TeamId = typeof TeamId.Type;

export const ChannelId = Schema.String.check(Schema.isMinLength(1));
export type ChannelId = typeof ChannelId.Type;

export const EventId = Schema.String.check(Schema.isMinLength(1));
export type EventId = typeof EventId.Type;

export const UserMri = Schema.String.check(Schema.isMinLength(1));
export type UserMri = typeof UserMri.Type;

export const Availability = Schema.Literals([
  "Available",
  "Busy",
  "DoNotDisturb",
  "BeRightBack",
  "Away",
  "Offline",
  "PresenceUnknown",
]);
export type Availability = typeof Availability.Type;

export const SettableAvailability = Schema.Literals([
  "Available",
  "Busy",
  "DoNotDisturb",
  "BeRightBack",
  "Away",
  "Offline",
]);
export type SettableAvailability = typeof SettableAvailability.Type;

export const ConversationKind = Schema.Literals(["dm", "group", "meeting", "channel"]);
export type ConversationKind = typeof ConversationKind.Type;

export const MeetingRsvpAction = Schema.Literals(["accept", "tentative", "decline"]);
export type MeetingRsvpAction = typeof MeetingRsvpAction.Type;

export const MeetingResponseStatus = Schema.Literals([
  "accepted",
  "tentative",
  "declined",
  "notResponded",
  "organizer",
]);
export type MeetingResponseStatus = typeof MeetingResponseStatus.Type;

export const LocalEndpointOwner = Schema.Literals(["app", "helper"]);
export type LocalEndpointOwner = typeof LocalEndpointOwner.Type;
