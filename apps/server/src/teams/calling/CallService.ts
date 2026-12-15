import type {
  CallDirection,
  CallMediaConfig,
  CallParticipant,
  CallPhase,
  CallQualityPreset,
  CallSignalEvent,
  CallSnapshot,
  InvalidInputError,
  JoinMeetingCallInput,
  LeaveCallInput,
  PrepareCallMediaInput,
  ReadOnlyModeError,
  SendRenegotiationAnswerInput,
  SendRenegotiationOfferInput,
  StartOneToOneCallInput,
  TeamsApiError,
  UpdateCallLocalStateInput,
} from "@teamdust/contracts";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";

export interface CallServiceShape {
  readonly getState: Effect.Effect<CallSnapshot | null>;
  readonly subscribe: Stream.Stream<CallSignalEvent>;
  readonly prepareMedia: (
    input: PrepareCallMediaInput,
  ) => Effect.Effect<CallMediaConfig, TeamsApiError | ReadOnlyModeError>;
  readonly joinMeeting: (
    input: JoinMeetingCallInput,
  ) => Effect.Effect<CallSnapshot, TeamsApiError | InvalidInputError | ReadOnlyModeError>;
  readonly startOneToOne: (
    input: StartOneToOneCallInput,
  ) => Effect.Effect<CallSnapshot, TeamsApiError | InvalidInputError | ReadOnlyModeError>;
  readonly sendRenegotiationAnswer: (
    input: SendRenegotiationAnswerInput,
  ) => Effect.Effect<{ readonly ok: true }, TeamsApiError>;
  readonly sendRenegotiationOffer: (
    input: SendRenegotiationOfferInput,
  ) => Effect.Effect<{ readonly ok: true }, TeamsApiError>;
  readonly updateLocalState: (
    input: UpdateCallLocalStateInput,
  ) => Effect.Effect<CallSnapshot, InvalidInputError>;
  readonly leave: (input: LeaveCallInput) => Effect.Effect<{ readonly left: true }, TeamsApiError>;
}

/** Unified calling service boundary implemented by FakeCallService and LiveCallService. */
export class CallService extends Context.Service<CallService, CallServiceShape>()(
  "@teamdust/server/teams/calling/CallService",
) {}

export interface InitialCallSnapshotOptions {
  readonly callId: string;
  readonly phase: CallPhase;
  readonly direction: CallDirection;
  readonly title: string;
  readonly conversationId: string | null;
  readonly joinUrl: string | null;
  readonly nowIso: string;
  readonly connected: boolean;
  readonly audioOnly: boolean;
  readonly qualityPreset: CallQualityPreset;
  readonly selfMri: string;
  readonly selfDisplayName: string;
  readonly dominantSpeakerMri: string | null;
  readonly remoteParticipants?: ReadonlyArray<CallParticipant>;
}

export function buildInitialSnapshot(options: InitialCallSnapshotOptions): CallSnapshot {
  const selfParticipant: CallParticipant = {
    mri: options.selfMri,
    displayName: options.selfDisplayName,
    isSelf: true,
    muted: false,
    videoEnabled: !options.audioOnly,
    screenSharing: false,
    isSpeaking: false,
  };
  return {
    callId: options.callId,
    phase: options.phase,
    direction: options.direction,
    title: options.title,
    conversationId: options.conversationId,
    joinUrl: options.joinUrl,
    startedAt: options.nowIso,
    connectedAt: options.connected ? options.nowIso : null,
    muted: false,
    cameraOn: !options.audioOnly,
    screenSharing: false,
    audioOnly: options.audioOnly,
    qualityPreset: options.qualityPreset,
    dominantSpeakerMri: options.dominantSpeakerMri,
    participants: [selfParticipant, ...(options.remoteParticipants ?? [])],
  };
}

export function applyLocalState(
  existing: CallSnapshot,
  input: UpdateCallLocalStateInput,
): CallSnapshot {
  const muted = input.muted ?? existing.muted;
  const cameraOn = input.cameraOn ?? existing.cameraOn;
  const screenSharing = input.screenSharing ?? existing.screenSharing;
  const audioOnly = input.audioOnly ?? existing.audioOnly;
  const qualityPreset = input.qualityPreset ?? existing.qualityPreset;
  const effectiveCamera = audioOnly ? false : cameraOn;

  return {
    ...existing,
    muted,
    cameraOn: effectiveCamera,
    screenSharing,
    audioOnly,
    qualityPreset,
    participants: existing.participants.map((p) =>
      p.isSelf ? { ...p, muted, videoEnabled: effectiveCamera, screenSharing } : p,
    ),
  };
}
