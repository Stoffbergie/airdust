import * as Schema from "effect/Schema";

/** A server the sound of a call can go through. */
export const CallRelay = Schema.Struct({
  urls: Schema.Array(Schema.String),
  username: Schema.optional(Schema.String),
  credential: Schema.optional(Schema.String),
});
export type CallRelay = typeof CallRelay.Type;

export const CallPersonView = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  isSelf: Schema.Boolean,
  isMuted: Schema.Boolean,
  avatarUrl: Schema.optional(Schema.String),
  /** What their sound is called inside the one stream everybody is mixed into. */
  soundIds: Schema.Array(Schema.Number),
});
export type CallPersonView = typeof CallPersonView.Type;

/** What the daemon tells the window that is in a call. */
export const CallEvent = Schema.Union([
  /** The other side of the connection the window offered. */
  Schema.Struct({ kind: Schema.Literal("answer"), sdp: Schema.String }),
  /** Teams wants to change the connection, which the window answers with `calls.answer`. */
  Schema.Struct({ kind: Schema.Literal("offer"), sdp: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("people"), people: Schema.Array(CallPersonView) }),
  /** Teams can no longer reach Airdust, while the meeting may well go on. */
  Schema.Struct({ kind: Schema.Literal("lost") }),
  /** Airdust itself cannot go on, while the meeting does. The window then leaves it. */
  Schema.Struct({ kind: Schema.Literal("failed") }),
  Schema.Struct({ kind: Schema.Literal("ended") }),
]);
export type CallEvent = typeof CallEvent.Type;

export const PrepareCallInput = Schema.Struct({
  callId: Schema.NonEmptyString,
  accountId: Schema.NonEmptyString,
  joinUrl: Schema.NonEmptyString,
});

/** What the window describes of its side of the connection, as an offer or an answer. */
export const CallSdpInput = Schema.Struct({
  callId: Schema.NonEmptyString,
  sdp: Schema.NonEmptyString,
});
