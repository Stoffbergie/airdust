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
  hasCamera: Schema.Boolean,
  isSharing: Schema.Boolean,
  avatarUrl: Schema.optional(Schema.String),
  /** What their sound is called inside the one stream everybody is mixed into. */
  soundIds: Schema.Array(Schema.Number),
});
export type CallPersonView = typeof CallPersonView.Type;

export const CallPictureKind = Schema.Literals(["camera", "screen"]);
export type CallPictureKind = typeof CallPictureKind.Type;

/** A picture that comes in, and the line of the connection it comes in over. */
export const CallPicture = Schema.Struct({
  personId: Schema.String,
  kind: CallPictureKind,
  mid: Schema.String,
  /** Whether Teams said that it sends it. Until then the line can still carry what was there. */
  isSent: Schema.Boolean,
});
export type CallPicture = typeof CallPicture.Type;

/** A picture that is on screen, and how many pixels wide it is there. */
export const WantedPicture = Schema.Struct({
  personId: Schema.NonEmptyString,
  kind: CallPictureKind,
  width: Schema.Number,
});
export type WantedPicture = typeof WantedPicture.Type;

/** One size of an own picture that Teams wants, in blocks of 16 by 16 pixels. */
export const CallPictureLayer = Schema.Struct({
  rid: Schema.optional(Schema.String),
  blocks: Schema.optional(Schema.Number),
  blocksPerSecond: Schema.optional(Schema.Number),
  framesPerSecond: Schema.optional(Schema.Number),
  bitsPerSecond: Schema.optional(Schema.Number),
});
export type CallPictureLayer = typeof CallPictureLayer.Type;

/** What the daemon tells the window that is in a call. */
export const CallEvent = Schema.Union([
  /** The other side of the connection the window offered. */
  Schema.Struct({ kind: Schema.Literal("answer"), sdp: Schema.String }),
  /** Teams wants to change the connection, which the window answers with `calls.answer`. */
  Schema.Struct({ kind: Schema.Literal("offer"), sdp: Schema.String }),
  /** Who is in the call. `hasViewers` also counts a recorder, which is not among the people. */
  Schema.Struct({
    kind: Schema.Literal("people"),
    people: Schema.Array(CallPersonView),
    hasViewers: Schema.Boolean,
    isRecorded: Schema.Boolean,
  }),
  /** Which pictures come in now, or are asked for. */
  Schema.Struct({ kind: Schema.Literal("pictures"), pictures: Schema.Array(CallPicture) }),
  /** Which sizes of an own picture somebody watches. The others need not be made. */
  Schema.Struct({
    kind: Schema.Literal("limits"),
    picture: CallPictureKind,
    layers: Schema.Array(CallPictureLayer),
  }),
  /** Whether this side waits to be let in. */
  Schema.Struct({ kind: Schema.Literal("waiting"), isWaiting: Schema.Boolean }),
  /** An organizer muted this side. */
  Schema.Struct({ kind: Schema.Literal("muted") }),
  /** Teams can no longer reach Airdust, while the meeting may well go on. */
  Schema.Struct({ kind: Schema.Literal("lost") }),
  /** Airdust itself cannot go on, while the meeting does. The window then leaves it. */
  Schema.Struct({ kind: Schema.Literal("failed"), problem: Schema.optional(Schema.String) }),
  /** Teams does not take the connection as offered, with its lines for pictures. */
  Schema.Struct({ kind: Schema.Literal("refused") }),
  Schema.Struct({ kind: Schema.Literal("ended") }),
]);
export type CallEvent = typeof CallEvent.Type;

export const PrepareCallInput = Schema.Struct({
  callId: Schema.NonEmptyString,
  accountId: Schema.NonEmptyString,
  joinUrl: Schema.NonEmptyString,
  /** Rings this person, instead of joining a meeting. */
  callee: Schema.optional(Schema.Struct({ id: Schema.NonEmptyString, displayName: Schema.String })),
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

/** Starts or stops an own picture. `size` is that of the camera. */
export const ShowPictureInput = Schema.Struct({
  callId: Schema.NonEmptyString,
  kind: CallPictureKind,
  isOn: Schema.Boolean,
  size: Schema.optional(Schema.Struct({ width: Schema.Number, height: Schema.Number })),
});
export type ShowPictureInput = typeof ShowPictureInput.Type;

/** Everything the window shows of the others. What it leaves out is not sent here. */
export const WatchCallInput = Schema.Struct({
  callId: Schema.NonEmptyString,
  pictures: Schema.Array(WantedPicture),
});
