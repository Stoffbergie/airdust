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
  /** This side of the call, on this device. */
  isSelf: Schema.Boolean,
  /** The same person as this side, on another device. */
  isOtherDevice: Schema.Boolean,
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
  /** Whether this side waits to be let in. */
  Schema.Struct({ kind: Schema.Literal("waiting"), isWaiting: Schema.Boolean }),
  /** An organizer muted this side. */
  Schema.Struct({ kind: Schema.Literal("muted") }),
  /** Teams can no longer reach Airdust, while the meeting may well go on. */
  Schema.Struct({ kind: Schema.Literal("lost") }),
  /** Airdust itself cannot go on, while the meeting does. The window then leaves it. */
  Schema.Struct({ kind: Schema.Literal("failed"), problem: Schema.optional(Schema.String) }),
  Schema.Struct({ kind: Schema.Literal("ended") }),
]);
export type CallEvent = typeof CallEvent.Type;

export const PrepareCallInput = Schema.Struct({
  callId: Schema.NonEmptyString,
  accountId: Schema.NonEmptyString,
  joinUrl: Schema.NonEmptyString,
});

/** The side of the connection that the window describes, as an offer. */
export const JoinCallInput = Schema.Struct({
  callId: Schema.NonEmptyString,
  sdp: Schema.NonEmptyString,
  isMuted: Schema.Boolean,
});

/** The same, as an answer to an offer of Teams. */
export const AnswerCallInput = Schema.Struct({
  callId: Schema.NonEmptyString,
  sdp: Schema.NonEmptyString,
});

export const MuteCallInput = Schema.Struct({
  callId: Schema.NonEmptyString,
  isMuted: Schema.Boolean,
});

/** What the window saw go right or wrong, for the log. */
export const NoteCallInput = Schema.Struct({ note: Schema.NonEmptyString });
