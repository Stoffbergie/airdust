import * as Schema from "effect/Schema";

import { NonEmptyString } from "./baseSchemas.ts";

const NullableString = Schema.NullOr(Schema.String);

export const CallQualityPreset = Schema.Literals(["audio", "eco", "balanced", "crisp"]);
export type CallQualityPreset = typeof CallQualityPreset.Type;

export const CallPhase = Schema.Literals([
  "idle",
  "ringing",
  "joining",
  "connected",
  "reconnecting",
  "ended",
  "failed",
]);
export type CallPhase = typeof CallPhase.Type;

export const CallDirection = Schema.Literals(["incoming", "outgoing", "meeting"]);
export type CallDirection = typeof CallDirection.Type;

export const CallIceServer = Schema.Struct({
  urls: Schema.Array(Schema.String),
  username: Schema.optional(Schema.String),
  credential: Schema.optional(Schema.String),
});
export type CallIceServer = typeof CallIceServer.Type;

export const CallParticipant = Schema.Struct({
  mri: NonEmptyString,
  displayName: Schema.String,
  isSelf: Schema.Boolean,
  muted: Schema.Boolean,
  videoEnabled: Schema.Boolean,
  screenSharing: Schema.Boolean,
  isSpeaking: Schema.Boolean,
});
export type CallParticipant = typeof CallParticipant.Type;

export const IncomingCallerInfo = Schema.Struct({
  mri: NonEmptyString,
  displayName: Schema.String,
  hasVideo: Schema.Boolean,
});
export type IncomingCallerInfo = typeof IncomingCallerInfo.Type;

export const CallSnapshot = Schema.Struct({
  callId: NonEmptyString,
  phase: CallPhase,
  direction: CallDirection,
  title: Schema.String,
  conversationId: NullableString,
  joinUrl: NullableString,
  startedAt: Schema.String,
  connectedAt: NullableString,
  muted: Schema.Boolean,
  cameraOn: Schema.Boolean,
  screenSharing: Schema.Boolean,
  audioOnly: Schema.Boolean,
  qualityPreset: CallQualityPreset,
  dominantSpeakerMri: NullableString,
  participants: Schema.Array(CallParticipant),
  error: NullableString,
  incomingFrom: Schema.NullOr(IncomingCallerInfo),
});
export type CallSnapshot = typeof CallSnapshot.Type;

export const CallMediaConfig = Schema.Struct({
  iceServers: Schema.Array(CallIceServer),
  region: Schema.String,
  mode: Schema.Literals(["live", "fake"]),
});
export type CallMediaConfig = typeof CallMediaConfig.Type;

export const CallSignalEvent = Schema.Union([
  Schema.TaggedStruct("StateChanged", {
    snapshot: Schema.NullOr(CallSnapshot),
  }),
  Schema.TaggedStruct("RemoteAnswer", {
    callId: NonEmptyString,
    sdp: NonEmptyString,
  }),
  Schema.TaggedStruct("RemoteOffer", {
    callId: NonEmptyString,
    sdp: NonEmptyString,
    mediaAnswerUrl: Schema.String,
    mediaLegId: Schema.String,
  }),
  Schema.TaggedStruct("CallEnded", {
    callId: NonEmptyString,
    reason: Schema.String,
  }),
]);
export type CallSignalEvent = typeof CallSignalEvent.Type;

export const PrepareCallMediaInput = Schema.Struct({
  tenantId: Schema.optional(NonEmptyString),
});
export type PrepareCallMediaInput = typeof PrepareCallMediaInput.Type;

export const JoinMeetingCallInput = Schema.Struct({
  tenantId: Schema.optional(NonEmptyString),
  joinUrl: NonEmptyString,
  title: Schema.String,
  conversationId: Schema.optional(NonEmptyString),
  sdpOffer: NonEmptyString,
  audioOnly: Schema.Boolean,
  qualityPreset: CallQualityPreset,
});
export type JoinMeetingCallInput = typeof JoinMeetingCallInput.Type;

export const StartOneToOneCallInput = Schema.Struct({
  tenantId: Schema.optional(NonEmptyString),
  peerMri: NonEmptyString,
  peerDisplayName: Schema.String,
  conversationId: Schema.optional(NonEmptyString),
  sdpOffer: NonEmptyString,
  audioOnly: Schema.Boolean,
  qualityPreset: CallQualityPreset,
});
export type StartOneToOneCallInput = typeof StartOneToOneCallInput.Type;

export const AcceptIncomingCallInput = Schema.Struct({
  callId: NonEmptyString,
  sdpAnswer: NonEmptyString,
  audioOnly: Schema.Boolean,
  qualityPreset: CallQualityPreset,
});
export type AcceptIncomingCallInput = typeof AcceptIncomingCallInput.Type;

export const RejectIncomingCallInput = Schema.Struct({
  callId: NonEmptyString,
});
export type RejectIncomingCallInput = typeof RejectIncomingCallInput.Type;

export const SendRenegotiationAnswerInput = Schema.Struct({
  callId: NonEmptyString,
  sdpAnswer: NonEmptyString,
  mediaAnswerUrl: NonEmptyString,
  mediaLegId: Schema.optional(Schema.String),
});
export type SendRenegotiationAnswerInput = typeof SendRenegotiationAnswerInput.Type;

export const SendRenegotiationOfferInput = Schema.Struct({
  callId: NonEmptyString,
  sdpOffer: NonEmptyString,
  audioOnly: Schema.Boolean,
});
export type SendRenegotiationOfferInput = typeof SendRenegotiationOfferInput.Type;

export const UpdateCallLocalStateInput = Schema.Struct({
  callId: NonEmptyString,
  muted: Schema.optional(Schema.Boolean),
  cameraOn: Schema.optional(Schema.Boolean),
  screenSharing: Schema.optional(Schema.Boolean),
  audioOnly: Schema.optional(Schema.Boolean),
  qualityPreset: Schema.optional(CallQualityPreset),
});
export type UpdateCallLocalStateInput = typeof UpdateCallLocalStateInput.Type;

export const LeaveCallInput = Schema.Struct({
  callId: Schema.optional(NonEmptyString),
});
export type LeaveCallInput = typeof LeaveCallInput.Type;
