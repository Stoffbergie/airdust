// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalDateInEffect:off effectFnOpportunity:off -- Effect 4 CallService coordinating Teams WebRTC signaling (Live + Fake).
import * as NodeCrypto from "node:crypto";

import {
  InvalidInputError,
  TeamsApiError,
  type AcceptIncomingCallInput,
  type CallMediaConfig,
  type CallParticipant,
  type CallSignalEvent,
  type CallSnapshot,
  type JoinMeetingCallInput,
  type LeaveCallInput,
  type PrepareCallMediaInput,
  type RejectIncomingCallInput,
  type SendRenegotiationAnswerInput,
  type SendRenegotiationOfferInput,
  type StartOneToOneCallInput,
  type UpdateCallLocalStateInput,
} from "@teamdust/contracts";
import { displayNameFromUpn } from "@teamdust/shared/avatarMri";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";

import { ServerConfig } from "../../config.ts";
import { TeamsApiClient, type TeamsAuthSession } from "../TeamsApi.ts";
import {
  buildAcceptanceAckPayload,
  buildIncomingAcceptPayload,
  leaveTeamsCall,
  postCallControlLink,
  startOneToOneCall,
  joinTeamsMeeting,
  type LocalParticipantIdentity,
  type TrouterCallbackLinks,
} from "./epconvClient.ts";
import { parseTeamsMeetingLink } from "./meetingLink.ts";
import { fromNgcSdp, toNgcSdp } from "./sdpNgc.ts";
import { fetchTrapIceServers } from "./trapRelay.ts";
import { TrouterClient, type TrouterSignalEvent } from "./trouterClient.ts";

export interface CallServiceShape {
  readonly getState: Effect.Effect<CallSnapshot | null>;
  readonly subscribe: Stream.Stream<CallSignalEvent>;
  readonly prepareMedia: (
    input: PrepareCallMediaInput,
  ) => Effect.Effect<CallMediaConfig, TeamsApiError>;
  readonly joinMeeting: (
    input: JoinMeetingCallInput,
  ) => Effect.Effect<CallSnapshot, TeamsApiError | InvalidInputError>;
  readonly startOneToOne: (
    input: StartOneToOneCallInput,
  ) => Effect.Effect<CallSnapshot, TeamsApiError>;
  readonly acceptIncoming: (
    input: AcceptIncomingCallInput,
  ) => Effect.Effect<CallSnapshot, TeamsApiError | InvalidInputError>;
  readonly rejectIncoming: (
    input: RejectIncomingCallInput,
  ) => Effect.Effect<{ readonly rejected: true }, TeamsApiError>;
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

export class CallService extends Context.Service<CallService, CallServiceShape>()(
  "@teamdust/server/teams/calling/CallService",
) {}

interface ActiveLiveCallContext {
  readonly callId: string;
  readonly participantId: string;
  readonly mediaLegId: string;
  readonly localParticipant: LocalParticipantIdentity;
  readonly links: TrouterCallbackLinks;
  readonly offerSdp: string;
  readonly session: TeamsAuthSession;
  leaveUrl: string | null;
  endUrl: string | null;
  renegotiationUrl: string | null;
  acceptanceUrl: string | null;
  rejectUrl: string | null;
  renegCounter: number;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function toCallError(operation: string, cause: unknown): TeamsApiError {
  return new TeamsApiError({
    operation,
    reason: cause instanceof Error ? cause.message : String(cause),
  });
}

function parseRosterParticipants(
  payload: Record<string, unknown>,
  selfMri: string,
  fallback: ReadonlyArray<CallParticipant>,
): ReadonlyArray<CallParticipant> {
  const roster = asRecord(payload.roster);
  const rawParticipants = roster.participants ?? payload.participants;
  const entries: Array<Record<string, unknown>> = [];

  if (Array.isArray(rawParticipants)) {
    for (const item of rawParticipants) {
      if (typeof item === "object" && item !== null) {
        entries.push(item as Record<string, unknown>);
      }
    }
  } else if (typeof rawParticipants === "object" && rawParticipants !== null) {
    for (const [key, value] of Object.entries(rawParticipants as Record<string, unknown>)) {
      if (typeof value === "object" && value !== null) {
        entries.push({ id: key, ...(value as Record<string, unknown>) });
      }
    }
  }

  if (entries.length === 0) return fallback;

  const parsed: Array<CallParticipant> = [];
  for (const entry of entries) {
    const details = asRecord(entry.details ?? entry.participant ?? entry);
    const mri = asString(details.id || entry.id || entry.mri).trim();
    if (mri.length === 0) continue;
    const displayName =
      asString(details.displayName || entry.displayName).trim() ||
      displayNameFromUpn(mri.replace(/^8:orgid:/, ""));
    const endpoints = asRecord(entry.endpoints);
    const firstEndpoint = Object.values(endpoints)[0];
    const epObj = asRecord(firstEndpoint);
    const mediaStreams = Array.isArray(epObj.mediaStreams) ? epObj.mediaStreams : [];
    const hasVideo = mediaStreams.some(
      (stream) =>
        asString(asRecord(stream).type).toLowerCase() === "video" &&
        asString(asRecord(stream).direction).toLowerCase().includes("send"),
    );
    const hasShare = mediaStreams.some(
      (stream) =>
        asString(asRecord(stream).type).toLowerCase().includes("sharing") &&
        asString(asRecord(stream).direction).toLowerCase().includes("send"),
    );
    parsed.push({
      mri,
      displayName,
      isSelf: mri.toLowerCase() === selfMri.toLowerCase(),
      muted: Boolean(epObj.isMuted ?? entry.isMuted ?? false),
      videoEnabled: hasVideo,
      screenSharing: hasShare,
      isSpeaking: false,
    });
  }

  return parsed.length > 0 ? parsed : fallback;
}

const fakeLayer = Layer.effect(
  CallService,
  Effect.gen(function* () {
    const stateRef = yield* Ref.make<CallSnapshot | null>(null);
    const eventsHub = yield* PubSub.unbounded<CallSignalEvent>();

    const setSnapshot = (snapshot: CallSnapshot | null) =>
      Effect.gen(function* () {
        yield* Ref.set(stateRef, snapshot);
        yield* PubSub.publish(eventsHub, { _tag: "StateChanged", snapshot });
      });

    return CallService.of({
      getState: Ref.get(stateRef),
      subscribe: Stream.fromEffect(Ref.get(stateRef)).pipe(
        Stream.map((snapshot): CallSignalEvent => ({ _tag: "StateChanged", snapshot })),
        Stream.concat(Stream.fromPubSub(eventsHub)),
      ),

      prepareMedia: () =>
        Effect.succeed({
          iceServers: [],
          region: "fake",
          mode: "fake",
        }),

      joinMeeting: (input) =>
        Effect.gen(function* () {
          const callId = NodeCrypto.randomUUID();
          const nowIso = new Date().toISOString();
          const snapshot: CallSnapshot = {
            callId,
            phase: "connected",
            direction: "meeting",
            title: input.title || "Teamdust Meeting",
            conversationId: input.conversationId ?? null,
            joinUrl: input.joinUrl,
            startedAt: nowIso,
            connectedAt: nowIso,
            muted: false,
            cameraOn: !input.audioOnly,
            screenSharing: false,
            audioOnly: input.audioOnly,
            qualityPreset: input.qualityPreset,
            dominantSpeakerMri: "8:orgid:maya-lin",
            participants: [
              {
                mri: "8:orgid:dirk-self",
                displayName: "You",
                isSelf: true,
                muted: false,
                videoEnabled: !input.audioOnly,
                screenSharing: false,
                isSpeaking: false,
              },
              {
                mri: "8:orgid:maya-lin",
                displayName: "Maya Lin",
                isSelf: false,
                muted: false,
                videoEnabled: true,
                screenSharing: false,
                isSpeaking: true,
              },
              {
                mri: "8:orgid:sam-okafor",
                displayName: "Sam Okafor",
                isSelf: false,
                muted: true,
                videoEnabled: false,
                screenSharing: false,
                isSpeaking: false,
              },
            ],
            error: null,
            incomingFrom: null,
          };
          yield* setSnapshot(snapshot);
          return snapshot;
        }),

      startOneToOne: (input) =>
        Effect.gen(function* () {
          const callId = NodeCrypto.randomUUID();
          const nowIso = new Date().toISOString();
          const snapshot: CallSnapshot = {
            callId,
            phase: "connected",
            direction: "outgoing",
            title: input.peerDisplayName || "Direct Call",
            conversationId: input.conversationId ?? null,
            joinUrl: null,
            startedAt: nowIso,
            connectedAt: nowIso,
            muted: false,
            cameraOn: !input.audioOnly,
            screenSharing: false,
            audioOnly: input.audioOnly,
            qualityPreset: input.qualityPreset,
            dominantSpeakerMri: input.peerMri,
            participants: [
              {
                mri: "8:orgid:dirk-self",
                displayName: "You",
                isSelf: true,
                muted: false,
                videoEnabled: !input.audioOnly,
                screenSharing: false,
                isSpeaking: false,
              },
              {
                mri: input.peerMri,
                displayName: input.peerDisplayName,
                isSelf: false,
                muted: false,
                videoEnabled: !input.audioOnly,
                screenSharing: false,
                isSpeaking: true,
              },
            ],
            error: null,
            incomingFrom: null,
          };
          yield* setSnapshot(snapshot);
          return snapshot;
        }),

      acceptIncoming: (input) =>
        Effect.gen(function* () {
          const existing = yield* Ref.get(stateRef);
          if (existing === null || existing.callId !== input.callId) {
            return yield* new InvalidInputError({
              reason: "No matching incoming call is ringing.",
            });
          }
          const updated: CallSnapshot = {
            ...existing,
            phase: "connected",
            connectedAt: new Date().toISOString(),
            cameraOn: !input.audioOnly,
            audioOnly: input.audioOnly,
            qualityPreset: input.qualityPreset,
          };
          yield* setSnapshot(updated);
          return updated;
        }),

      rejectIncoming: (input) =>
        Effect.gen(function* () {
          yield* setSnapshot(null);
          yield* PubSub.publish(eventsHub, {
            _tag: "CallEnded",
            callId: input.callId,
            reason: "Rejected",
          });
          return { rejected: true } as const;
        }),

      sendRenegotiationAnswer: () => Effect.succeed({ ok: true } as const),
      sendRenegotiationOffer: () => Effect.succeed({ ok: true } as const),

      updateLocalState: (input) =>
        Effect.gen(function* () {
          const existing = yield* Ref.get(stateRef);
          if (existing === null || existing.callId !== input.callId) {
            return yield* new InvalidInputError({
              reason: "No active call found.",
            });
          }
          const muted = input.muted ?? existing.muted;
          const cameraOn = input.cameraOn ?? existing.cameraOn;
          const screenSharing = input.screenSharing ?? existing.screenSharing;
          const audioOnly = input.audioOnly ?? existing.audioOnly;
          const qualityPreset = input.qualityPreset ?? existing.qualityPreset;
          const updated: CallSnapshot = {
            ...existing,
            muted,
            cameraOn: audioOnly ? false : cameraOn,
            screenSharing,
            audioOnly,
            qualityPreset,
            participants: existing.participants.map((p) =>
              p.isSelf
                ? { ...p, muted, videoEnabled: audioOnly ? false : cameraOn, screenSharing }
                : p,
            ),
          };
          yield* setSnapshot(updated);
          return updated;
        }),

      leave: (input) =>
        Effect.gen(function* () {
          const existing = yield* Ref.get(stateRef);
          const callId = input.callId ?? existing?.callId ?? "none";
          yield* setSnapshot(null);
          yield* PubSub.publish(eventsHub, {
            _tag: "CallEnded",
            callId,
            reason: "Ended by user",
          });
          return { left: true } as const;
        }),
    });
  }),
);

const liveLayer = Layer.effect(
  CallService,
  Effect.gen(function* () {
    const services = yield* Effect.context<never>();
    const runSync = Effect.runSyncWith(services);
    const stateRef = yield* Ref.make<CallSnapshot | null>(null);
    const eventsHub = yield* PubSub.unbounded<CallSignalEvent>();

    const apiClients = new Map<string, TeamsApiClient>();
    let activeTrouter: TrouterClient | null = null;
    let activeCall: ActiveLiveCallContext | null = null;

    const getApiClient = (tenantId?: string): TeamsApiClient => {
      const key = tenantId ?? "__default__";
      const existing = apiClients.get(key);
      if (existing !== undefined) return existing;
      const created = new TeamsApiClient(tenantId);
      apiClients.set(key, created);
      return created;
    };

    const publishEvent = (event: CallSignalEvent): void => {
      runSync(PubSub.publish(eventsHub, event));
    };

    const setSnapshotSync = (snapshot: CallSnapshot | null): void => {
      runSync(Ref.set(stateRef, snapshot));
      publishEvent({ _tag: "StateChanged", snapshot });
    };

    const getSnapshotSync = (): CallSnapshot | null => runSync(Ref.get(stateRef));

    const stopTrouter = (): void => {
      if (activeTrouter !== null) {
        activeTrouter.stop();
        activeTrouter = null;
      }
    };

    const handleTrouterSignal = (event: TrouterSignalEvent): void => {
      const call = activeCall;
      const snapshot = getSnapshotSync();
      if (call === null || snapshot === null) return;

      const payload = asRecord(event.payload);

      if (event.kind === "mediaAnswer") {
        const acceptance = asRecord(payload.callAcceptance ?? payload.mediaAnswer ?? payload);
        const mediaContent = asRecord(acceptance.mediaContent);
        const blob = asString(mediaContent.blob).trim();
        const links = asRecord(acceptance.links);
        const ackUrl = asString(links.acknowledgement).trim();
        const renegUrl = asString(links.mediaRenegotiation).trim();
        const endUrl = asString(links.end).trim();
        if (renegUrl.length > 0) call.renegotiationUrl = renegUrl;
        if (endUrl.length > 0) call.endUrl = endUrl;

        if (ackUrl.length > 0) {
          void postCallControlLink({
            skypeToken: call.session.skypeToken,
            url: ackUrl,
            body: buildAcceptanceAckPayload(call.links),
            chainId: call.callId,
            conversationServiceUrl: call.session.regionGtms.callingConversationServiceUrl,
          }).catch(() => {});
        }

        if (blob.length > 0) {
          const parsed = fromNgcSdp(blob, call.offerSdp);
          publishEvent({
            _tag: "RemoteAnswer",
            callId: call.callId,
            sdp: parsed.browserSdp,
          });
          setSnapshotSync({
            ...snapshot,
            phase: "connected",
            connectedAt: snapshot.connectedAt ?? new Date().toISOString(),
            error: null,
          });
        }
        return;
      }

      if (event.kind === "mediaRenegotiation") {
        const negotiation = asRecord(payload.mediaNegotiation ?? payload);
        const mediaContent = asRecord(negotiation.mediaContent);
        const blob = asString(mediaContent.blob).trim();
        const links = asRecord(negotiation.links);
        const mediaAnswerUrl = asString(links.mediaAnswer).trim();
        const mediaLegId = asString(mediaContent.mediaLegId).trim() || call.mediaLegId;
        if (blob.length > 0 && mediaAnswerUrl.length > 0) {
          const parsed = fromNgcSdp(blob, call.offerSdp);
          publishEvent({
            _tag: "RemoteOffer",
            callId: call.callId,
            sdp: parsed.browserSdp,
            mediaAnswerUrl,
            mediaLegId,
          });
        }
        return;
      }

      if (event.kind === "rosterUpdate") {
        const links = asRecord(payload.links);
        const leave = asString(links.leave).trim();
        if (leave.length > 0) call.leaveUrl = leave;
        const participants = parseRosterParticipants(
          payload,
          call.localParticipant.mri,
          snapshot.participants,
        );
        setSnapshotSync({ ...snapshot, participants });
        return;
      }

      if (event.kind === "callUpdate") {
        const dominant = asRecord(payload.dominantSpeakerInformation);
        const history = Array.isArray(dominant.dominantSpeakerHistory)
          ? dominant.dominantSpeakerHistory
          : [];
        const topSpeaker = asString(history[0]).trim();
        if (topSpeaker.length > 0) {
          const participants = snapshot.participants.map((p) => ({
            ...p,
            isSpeaking: p.mri.toLowerCase() === topSpeaker.toLowerCase(),
          }));
          setSnapshotSync({
            ...snapshot,
            dominantSpeakerMri: topSpeaker,
            participants,
          });
        }
        return;
      }

      if (event.kind === "callEnd") {
        const callEnd = asRecord(payload.callEnd ?? payload);
        const phrase = asString(callEnd.phrase).trim() || "Call ended";
        const endedCallId = call.callId;
        activeCall = null;
        stopTrouter();
        setSnapshotSync(null);
        publishEvent({ _tag: "CallEnded", callId: endedCallId, reason: phrase });
      }
    };

    const ensureTrouterConnected = async (session: TeamsAuthSession): Promise<TrouterClient> => {
      if (activeTrouter !== null && activeTrouter.currentAllocation !== null) {
        return activeTrouter;
      }
      stopTrouter();
      const trouterRegion = session.region === "eu" || session.region === "emea" ? "eu" : "global";
      const client = new TrouterClient({
        skypeToken: session.skypeToken,
        authToken: session.authToken.token,
        region: trouterRegion,
        registrarUrl: session.regionGtms.callingRegistrarUrl,
        register: false,
        onEvent: handleTrouterSignal,
      });
      await client.connect();
      activeTrouter = client;
      return client;
    };

    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        activeCall = null;
        stopTrouter();
      }),
    );

    return CallService.of({
      getState: Ref.get(stateRef),
      subscribe: Stream.fromEffect(Ref.get(stateRef)).pipe(
        Stream.map((snapshot): CallSignalEvent => ({ _tag: "StateChanged", snapshot })),
        Stream.concat(Stream.fromPubSub(eventsHub)),
      ),

      prepareMedia: (input) =>
        Effect.tryPromise({
          try: async () => {
            const api = getApiClient(input.tenantId);
            const session = await api.ensureSession();
            const [trap] = await Promise.all([
              fetchTrapIceServers({
                skypeToken: session.skypeToken,
                region: session.region,
              }),
              ensureTrouterConnected(session),
            ]);
            return {
              iceServers: trap.iceServers.map((server) => ({
                urls: [...server.urls],
                ...(server.username !== undefined ? { username: server.username } : {}),
                ...(server.credential !== undefined ? { credential: server.credential } : {}),
              })),
              region: session.region,
              mode: "live" as const,
            };
          },
          catch: (cause) => toCallError("calls.prepareMedia", cause),
        }),

      joinMeeting: (input) =>
        Effect.gen(function* () {
          const locator = parseTeamsMeetingLink(input.joinUrl);
          if (locator === null) {
            return yield* new InvalidInputError({
              reason: "Unsupported Microsoft Teams meeting join URL.",
            });
          }

          return yield* Effect.tryPromise({
            try: async () => {
              const api = getApiClient(input.tenantId);
              const session = await api.ensureSession();
              const trouter = await ensureTrouterConnected(session);
              const allocation = trouter.currentAllocation;
              if (allocation === null) {
                throw new Error("Trouter allocation unavailable.");
              }

              const localParticipant: LocalParticipantIdentity = {
                mri: session.selfMri,
                displayName: displayNameFromUpn(session.upn),
                endpointId: trouter.endpointId,
              };
              const ngcOffer = toNgcSdp({
                sdp: input.sdpOffer,
                audioOnly: input.audioOnly,
              });
              const result = await joinTeamsMeeting({
                skypeToken: session.skypeToken,
                locator,
                localParticipant,
                trouterSurl: allocation.surl,
                sdpOffer: ngcOffer,
                modalities: input.audioOnly ? ["Audio"] : ["Audio", "Video"],
                conversationServiceUrl: session.regionGtms.callingConversationServiceUrl,
              });

              activeCall = {
                callId: result.callId,
                participantId: result.participantId,
                mediaLegId: result.mediaLegId,
                localParticipant,
                links: result.links,
                offerSdp: input.sdpOffer,
                session,
                leaveUrl: result.leaveUrl,
                endUrl: null,
                renegotiationUrl: null,
                acceptanceUrl: null,
                rejectUrl: null,
                renegCounter: 0,
              };

              const nowIso = new Date().toISOString();
              const snapshot: CallSnapshot = {
                callId: result.callId,
                phase: result.sdpAnswer !== null ? "connected" : "joining",
                direction: "meeting",
                title: input.title || "Teams Meeting",
                conversationId: input.conversationId ?? locator.threadId,
                joinUrl: input.joinUrl,
                startedAt: nowIso,
                connectedAt: result.sdpAnswer !== null ? nowIso : null,
                muted: false,
                cameraOn: !input.audioOnly,
                screenSharing: false,
                audioOnly: input.audioOnly,
                qualityPreset: input.qualityPreset,
                dominantSpeakerMri: null,
                participants: [
                  {
                    mri: session.selfMri,
                    displayName: localParticipant.displayName,
                    isSelf: true,
                    muted: false,
                    videoEnabled: !input.audioOnly,
                    screenSharing: false,
                    isSpeaking: false,
                  },
                ],
                error: null,
                incomingFrom: null,
              };
              setSnapshotSync(snapshot);

              if (result.sdpAnswer !== null) {
                const parsed = fromNgcSdp(result.sdpAnswer, input.sdpOffer);
                publishEvent({
                  _tag: "RemoteAnswer",
                  callId: result.callId,
                  sdp: parsed.browserSdp,
                });
              }

              return snapshot;
            },
            catch: (cause) => toCallError("calls.joinMeeting", cause),
          });
        }),

      startOneToOne: (input) =>
        Effect.tryPromise({
          try: async () => {
            const api = getApiClient(input.tenantId);
            const session = await api.ensureSession();
            const trouter = await ensureTrouterConnected(session);
            const allocation = trouter.currentAllocation;
            if (allocation === null) {
              throw new Error("Trouter allocation unavailable.");
            }

            const localParticipant: LocalParticipantIdentity = {
              mri: session.selfMri,
              displayName: displayNameFromUpn(session.upn),
              endpointId: trouter.endpointId,
            };
            const ngcOffer = toNgcSdp({
              sdp: input.sdpOffer,
              audioOnly: input.audioOnly,
            });
            const result = await startOneToOneCall({
              skypeToken: session.skypeToken,
              peerMri: input.peerMri,
              peerDisplayName: input.peerDisplayName,
              ...(input.conversationId !== undefined ? { threadId: input.conversationId } : {}),
              localParticipant,
              trouterSurl: allocation.surl,
              sdpOffer: ngcOffer,
              modalities: input.audioOnly ? ["Audio"] : ["Audio", "Video"],
              conversationServiceUrl: session.regionGtms.callingConversationServiceUrl,
            });

            activeCall = {
              callId: result.callId,
              participantId: result.participantId,
              mediaLegId: result.mediaLegId,
              localParticipant,
              links: result.links,
              offerSdp: input.sdpOffer,
              session,
              leaveUrl: result.leaveUrl,
              endUrl: null,
              renegotiationUrl: null,
              acceptanceUrl: null,
              rejectUrl: null,
              renegCounter: 0,
            };

            const nowIso = new Date().toISOString();
            const snapshot: CallSnapshot = {
              callId: result.callId,
              phase: "ringing",
              direction: "outgoing",
              title: input.peerDisplayName || "Call",
              conversationId: input.conversationId ?? null,
              joinUrl: null,
              startedAt: nowIso,
              connectedAt: null,
              muted: false,
              cameraOn: !input.audioOnly,
              screenSharing: false,
              audioOnly: input.audioOnly,
              qualityPreset: input.qualityPreset,
              dominantSpeakerMri: null,
              participants: [
                {
                  mri: session.selfMri,
                  displayName: localParticipant.displayName,
                  isSelf: true,
                  muted: false,
                  videoEnabled: !input.audioOnly,
                  screenSharing: false,
                  isSpeaking: false,
                },
                {
                  mri: input.peerMri,
                  displayName: input.peerDisplayName,
                  isSelf: false,
                  muted: false,
                  videoEnabled: false,
                  screenSharing: false,
                  isSpeaking: false,
                },
              ],
              error: null,
              incomingFrom: null,
            };
            setSnapshotSync(snapshot);
            return snapshot;
          },
          catch: (cause) => toCallError("calls.startOneToOne", cause),
        }),

      acceptIncoming: (input) =>
        Effect.gen(function* () {
          const call = activeCall;
          const existing = yield* Ref.get(stateRef);
          if (
            call === null ||
            existing === null ||
            call.callId !== input.callId ||
            call.acceptanceUrl === null
          ) {
            return yield* new InvalidInputError({
              reason: "No matching incoming call to accept.",
            });
          }
          const acceptanceUrl = call.acceptanceUrl;
          return yield* Effect.tryPromise({
            try: async () => {
              const ngcAnswer = toNgcSdp({
                sdp: input.sdpAnswer,
                audioOnly: input.audioOnly,
              });
              await postCallControlLink({
                skypeToken: call.session.skypeToken,
                url: acceptanceUrl,
                body: buildIncomingAcceptPayload({
                  localParticipant: call.localParticipant,
                  participantId: call.participantId,
                  mediaLegId: call.mediaLegId,
                  sdpAnswer: ngcAnswer,
                  links: call.links,
                  modalities: input.audioOnly ? ["Audio"] : ["Audio", "Video"],
                }),
                chainId: call.callId,
                conversationServiceUrl: call.session.regionGtms.callingConversationServiceUrl,
              });
              const updated: CallSnapshot = {
                ...existing,
                phase: "connected",
                connectedAt: new Date().toISOString(),
                cameraOn: !input.audioOnly,
                audioOnly: input.audioOnly,
                qualityPreset: input.qualityPreset,
              };
              setSnapshotSync(updated);
              return updated;
            },
            catch: (cause) => toCallError("calls.acceptIncoming", cause),
          });
        }),

      rejectIncoming: (input) =>
        Effect.tryPromise({
          try: async () => {
            const call = activeCall;
            if (call !== null && call.callId === input.callId && call.rejectUrl !== null) {
              await postCallControlLink({
                skypeToken: call.session.skypeToken,
                url: call.rejectUrl,
                body: {},
                chainId: call.callId,
                conversationServiceUrl: call.session.regionGtms.callingConversationServiceUrl,
              }).catch(() => {});
            }
            activeCall = null;
            stopTrouter();
            setSnapshotSync(null);
            publishEvent({ _tag: "CallEnded", callId: input.callId, reason: "Declined" });
            return { rejected: true } as const;
          },
          catch: (cause) => toCallError("calls.rejectIncoming", cause),
        }),

      sendRenegotiationAnswer: (input) =>
        Effect.tryPromise({
          try: async () => {
            const call = activeCall;
            if (call === null || call.callId !== input.callId) {
              return { ok: true } as const;
            }
            const ngcAnswer = toNgcSdp({ sdp: input.sdpAnswer });
            await postCallControlLink({
              skypeToken: call.session.skypeToken,
              url: input.mediaAnswerUrl,
              body: {
                mediaAnswer: {
                  sender: {
                    id: call.localParticipant.mri,
                    displayName: call.localParticipant.displayName,
                    endpointId: call.localParticipant.endpointId,
                    participantId: call.participantId,
                    languageId: "en-US",
                  },
                  mediaContent: {
                    contentType: "application/sdp-ngc-1.0",
                    blob: ngcAnswer,
                  },
                },
              },
              chainId: call.callId,
              conversationServiceUrl: call.session.regionGtms.callingConversationServiceUrl,
            });
            return { ok: true } as const;
          },
          catch: (cause) => toCallError("calls.sendRenegotiationAnswer", cause),
        }),

      sendRenegotiationOffer: (input) =>
        Effect.tryPromise({
          try: async () => {
            const call = activeCall;
            if (call === null || call.callId !== input.callId || call.renegotiationUrl === null) {
              return { ok: true } as const;
            }
            call.renegCounter += 1;
            const ngcOffer = toNgcSdp({
              sdp: input.sdpOffer,
              audioOnly: input.audioOnly,
            });
            await postCallControlLink({
              skypeToken: call.session.skypeToken,
              url: call.renegotiationUrl,
              body: {
                mediaNegotiation: {
                  callModalities: input.audioOnly ? ["Audio"] : ["Audio", "Video"],
                  negotiationTag: `${call.participantId};v_${call.renegCounter}`,
                  sender: {
                    id: call.localParticipant.mri,
                    displayName: call.localParticipant.displayName,
                    endpointId: call.localParticipant.endpointId,
                    participantId: call.participantId,
                    languageId: "en-US",
                  },
                  links: {
                    mediaAnswer: call.links.mediaAnswer,
                  },
                  mediaContent: {
                    contentType: "application/sdp-ngc-1.0",
                    blob: ngcOffer,
                  },
                },
              },
              chainId: call.callId,
              conversationServiceUrl: call.session.regionGtms.callingConversationServiceUrl,
            });
            return { ok: true } as const;
          },
          catch: (cause) => toCallError("calls.sendRenegotiationOffer", cause),
        }),

      updateLocalState: (input) =>
        Effect.gen(function* () {
          const existing = yield* Ref.get(stateRef);
          if (existing === null || existing.callId !== input.callId) {
            return yield* new InvalidInputError({
              reason: "No active call found.",
            });
          }
          const muted = input.muted ?? existing.muted;
          const cameraOn = input.cameraOn ?? existing.cameraOn;
          const screenSharing = input.screenSharing ?? existing.screenSharing;
          const audioOnly = input.audioOnly ?? existing.audioOnly;
          const qualityPreset = input.qualityPreset ?? existing.qualityPreset;
          const updated: CallSnapshot = {
            ...existing,
            muted,
            cameraOn: audioOnly ? false : cameraOn,
            screenSharing,
            audioOnly,
            qualityPreset,
            participants: existing.participants.map((p) =>
              p.isSelf
                ? { ...p, muted, videoEnabled: audioOnly ? false : cameraOn, screenSharing }
                : p,
            ),
          };
          setSnapshotSync(updated);
          return updated;
        }),

      leave: (input) =>
        Effect.tryPromise({
          try: async () => {
            const call = activeCall;
            const callId = input.callId ?? call?.callId ?? "none";
            if (call !== null) {
              const targetUrl = call.leaveUrl ?? call.endUrl;
              if (targetUrl !== null) {
                await leaveTeamsCall({
                  skypeToken: call.session.skypeToken,
                  leaveUrl: targetUrl,
                  localParticipant: call.localParticipant,
                  participantId: call.participantId,
                  chainId: call.callId,
                  conversationServiceUrl: call.session.regionGtms.callingConversationServiceUrl,
                }).catch(() => {});
              }
            }
            activeCall = null;
            stopTrouter();
            setSnapshotSync(null);
            publishEvent({ _tag: "CallEnded", callId, reason: "Ended by user" });
            return { left: true } as const;
          },
          catch: (cause) => toCallError("calls.leave", cause),
        }),
    });
  }),
);

export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    return config.mode === "fake" ? fakeLayer : liveLayer;
  }),
);
