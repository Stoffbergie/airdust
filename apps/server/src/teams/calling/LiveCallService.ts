// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalDateInEffect:off effectFnOpportunity:off -- Live CallService coordinating Teams WebRTC signaling over Trouter v4, TRAP, and Flightproxy epconv.
import * as NodeCrypto from "node:crypto";

import {
  InvalidInputError,
  ReadOnlyModeError,
  TeamsApiError,
  type CallParticipant,
  type CallSignalEvent,
  type CallSnapshot,
} from "@teamdust/contracts";
import { displayNameFromUpn } from "@teamdust/shared/avatarMri";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";

import { ServerConfig } from "../../config.ts";
import {
  getSharedTeamsApiClient,
  type TeamsApiClient,
  type TeamsAuthSession,
} from "../TeamsApi.ts";
import { discoverTeamsAccounts } from "../tokenStore.ts";
import {
  applyLocalState,
  buildInitialSnapshot,
  CallService,
  createCallSubscriptionStream,
} from "./CallService.ts";
import {
  buildAcceptanceAckPayload,
  buildTrouterCallbackLinks,
  joinTeamsMeeting,
  leaveTeamsCall,
  postCallControlLink,
  startOneToOneCall,
  type LocalParticipantIdentity,
  type TrouterCallbackLinks,
} from "./epconvClient.ts";
import { parseTeamsMeetingLink } from "./meetingLink.ts";
import { fromNgcSdp, toNgcSdp } from "./sdpNgc.ts";
import { clearTrapIceCache, fetchTrapIceServers } from "./trapRelay.ts";
import { TrouterClient, type TrouterSignalEvent } from "./trouterClient.ts";

interface ActiveLiveCallContext {
  readonly callId: string;
  readonly ownerClientId: string | null;
  readonly participantId: string;
  readonly mediaLegId: string;
  readonly localParticipant: LocalParticipantIdentity;
  readonly links: TrouterCallbackLinks;
  readonly session: TeamsAuthSession;
  offerSdp: string;
  leaveUrl: string | null;
  endUrl: string | null;
  renegotiationUrl: string | null;
  pendingMediaAnswerUrl: string | null;
  renegCounter: number;
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

async function resolveTeamsApiClient(tenantId?: string): Promise<TeamsApiClient> {
  if (tenantId !== undefined && tenantId.trim().length > 0) {
    return getSharedTeamsApiClient(tenantId.trim());
  }
  const accounts = await discoverTeamsAccounts();
  const first = accounts[0];
  if (first === undefined) {
    throw new Error("No signed-in Microsoft Teams account found.");
  }
  return getSharedTeamsApiClient(first.tenantId);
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
  const rosterType = asString(roster.type || payload.type)
    .trim()
    .toLowerCase();
  const previousByKey = new Map<string, CallParticipant>();
  for (const participant of fallback) {
    previousByKey.set(participant.mri.toLowerCase(), participant);
  }
  const merged = new Map<string, CallParticipant>(rosterType === "full" ? [] : previousByKey);
  let mutated = false;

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
      if (value === null) {
        if (key.trim().length > 0) {
          merged.delete(key.trim().toLowerCase());
          mutated = true;
        }
      } else if (typeof value === "object") {
        entries.push({ id: key, ...(value as Record<string, unknown>) });
      }
    }
  }

  for (const entry of entries) {
    const details = asRecord(entry.details ?? entry.participant ?? entry);
    const mri = asString(details.id || entry.id || entry.mri).trim();
    if (mri.length === 0) continue;
    const key = mri.toLowerCase();

    const endpointsObj =
      typeof entry.endpoints === "object" && entry.endpoints !== null
        ? (entry.endpoints as Record<string, unknown>)
        : null;
    if (endpointsObj !== null && Object.keys(endpointsObj).length === 0) {
      merged.delete(key);
      mutated = true;
      continue;
    }

    const activeEndpoints =
      endpointsObj !== null
        ? Object.values(endpointsObj).filter(
            (value): value is Record<string, unknown> =>
              typeof value === "object" && value !== null,
          )
        : [];

    const existing = merged.get(key) ?? previousByKey.get(key);
    const displayName =
      asString(details.displayName || entry.displayName).trim() ||
      existing?.displayName ||
      displayNameFromUpn(mri.replace(/^8:orgid:/, ""));
    const hasMediaStreams = activeEndpoints.some((ep) => Array.isArray(ep.mediaStreams));
    const mediaStreams = activeEndpoints.flatMap((ep) =>
      Array.isArray(ep.mediaStreams) ? ep.mediaStreams : [],
    );
    const hasVideo = hasMediaStreams
      ? mediaStreams.some(
          (stream) =>
            asString(asRecord(stream).type).toLowerCase() === "video" &&
            asString(asRecord(stream).direction).toLowerCase().includes("send"),
        )
      : (existing?.videoEnabled ?? false);
    const hasShare = hasMediaStreams
      ? mediaStreams.some(
          (stream) =>
            asString(asRecord(stream).type).toLowerCase().includes("sharing") &&
            asString(asRecord(stream).direction).toLowerCase().includes("send"),
        )
      : (existing?.screenSharing ?? false);
    const mutedRaw =
      activeEndpoints.find((ep) => ep.isMuted !== undefined)?.isMuted ?? entry.isMuted;

    merged.set(key, {
      mri,
      displayName,
      isSelf: key === selfMri.toLowerCase(),
      muted: mutedRaw !== undefined ? Boolean(mutedRaw) : (existing?.muted ?? false),
      videoEnabled: hasVideo,
      screenSharing: hasShare,
      isSpeaking: existing?.isSpeaking ?? false,
    });
    mutated = true;
  }

  if (!mutated) return fallback;
  if (rosterType === "full" && merged.size === 0) return fallback;
  return [...merged.values()];
}

export const layer = Layer.effect(
  CallService,
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    const isReadOnly = config.mode === "readonly";
    const services = yield* Effect.context<never>();
    const runSync = Effect.runSyncWith(services);
    const stateRef = yield* Ref.make<CallSnapshot | null>(null);
    const eventsHub = yield* PubSub.unbounded<CallSignalEvent>();

    let activeTrouter: TrouterClient | null = null;
    let activeTrouterTenantId: string | null = null;
    let connectingTrouter: {
      readonly tenantId: string;
      readonly client: TrouterClient;
      readonly promise: Promise<TrouterClient>;
    } | null = null;
    let activeCall: ActiveLiveCallContext | null = null;
    let startingCall = false;
    const activeSubscribers = new Map<string, number>();

    const publishEvent = (event: CallSignalEvent): void => {
      runSync(PubSub.publish(eventsHub, event));
    };

    const setSnapshotSync = (snapshot: CallSnapshot | null): void => {
      runSync(Ref.set(stateRef, snapshot));
      publishEvent({ _tag: "StateChanged", snapshot });
    };

    const getSnapshotSync = (): CallSnapshot | null => runSync(Ref.get(stateRef));

    const stopTrouter = (): void => {
      if (connectingTrouter !== null) {
        const pending = connectingTrouter;
        connectingTrouter = null;
        pending.client.stop();
      }
      if (activeTrouter !== null) {
        activeTrouter.stop();
        activeTrouter = null;
      }
      activeTrouterTenantId = null;
    };

    const leaveCallInternal = async (
      callIdFilter?: string,
      reason = "Ended by user",
    ): Promise<void> => {
      const call = activeCall;
      if (callIdFilter !== undefined && (call === null || call.callId !== callIdFilter)) {
        return;
      }
      const callId = callIdFilter ?? call?.callId ?? "none";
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
      if (activeCall === call) {
        activeCall = null;
        stopTrouter();
        setSnapshotSync(null);
        publishEvent({ _tag: "CallEnded", callId, reason });
      }
    };

    const handleCallAcceptance = (
      call: ActiveLiveCallContext,
      acceptance: Record<string, unknown>,
    ): void => {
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
        const browserSdp = fromNgcSdp(blob, call.offerSdp);
        publishEvent({
          _tag: "RemoteAnswer",
          callId: call.callId,
          sdp: browserSdp,
        });
        const snapshot = getSnapshotSync();
        if (snapshot !== null && snapshot.callId === call.callId) {
          setSnapshotSync({
            ...snapshot,
            phase: "connected",
            connectedAt: snapshot.connectedAt ?? new Date().toISOString(),
          });
        }
      }
    };

    const handleTrouterSignal = (event: TrouterSignalEvent): void => {
      const call = activeCall;
      const snapshot = getSnapshotSync();
      if (call === null || snapshot === null) return;

      const payload = asRecord(event.payload);

      if (event.kind === "mediaAnswer") {
        const acceptance = asRecord(payload.callAcceptance ?? payload.mediaAnswer ?? payload);
        handleCallAcceptance(call, acceptance);
        return;
      }

      if (event.kind === "mediaRenegotiation") {
        const negotiation = asRecord(payload.mediaNegotiation ?? payload);
        const mediaContent = asRecord(negotiation.mediaContent);
        const blob = asString(mediaContent.blob).trim();
        const links = asRecord(negotiation.links);
        const mediaAnswerUrl = asString(links.mediaAnswer).trim();
        const mediaLegId = asString(mediaContent.mediaLegId).trim() || call.mediaLegId;
        if (blob.length > 0 && mediaAnswerUrl.startsWith("https://")) {
          call.pendingMediaAnswerUrl = mediaAnswerUrl;
          const browserSdp = fromNgcSdp(blob, call.offerSdp);
          publishEvent({
            _tag: "RemoteOffer",
            callId: call.callId,
            sdp: browserSdp,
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
      if (
        activeTrouter !== null &&
        activeTrouter.isConnected &&
        activeTrouterTenantId === session.tenantId
      ) {
        return activeTrouter;
      }
      if (connectingTrouter !== null && connectingTrouter.tenantId === session.tenantId) {
        return connectingTrouter.promise;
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
        onStateChange: (state) => {
          if (state === "closed" && activeTrouter === client) {
            activeTrouter = null;
            activeTrouterTenantId = null;
          }
        },
      });
      const promise = (async () => {
        try {
          await client.connect();
          if (connectingTrouter?.client !== client) {
            client.stop();
            throw new Error("Trouter connection was cancelled.");
          }
          activeTrouter = client;
          activeTrouterTenantId = session.tenantId;
          return client;
        } finally {
          if (connectingTrouter?.client === client) {
            connectingTrouter = null;
          }
        }
      })();
      connectingTrouter = { tenantId: session.tenantId, client, promise };
      return promise;
    };

    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        activeCall = null;
        stopTrouter();
        clearTrapIceCache();
      }),
    );

    return CallService.of({
      getState: Ref.get(stateRef),
      subscribe: (input) =>
        createCallSubscriptionStream({
          clientId: input.clientId,
          activeSubscribers,
          stateRef,
          eventsHub,
          onClientDisconnected: (clientId) =>
            Effect.sync(() => {
              if (activeCall !== null && activeCall.ownerClientId === clientId) {
                void leaveCallInternal(activeCall.callId, "Client disconnected");
              }
            }),
        }),

      prepareMedia: (input) =>
        Effect.gen(function* () {
          if (isReadOnly) {
            return yield* new ReadOnlyModeError({ operation: "calls.prepareMedia" });
          }
          return yield* Effect.tryPromise({
            try: async () => {
              const api = await resolveTeamsApiClient(input.tenantId);
              const session = await api.ensureSession();
              const [trap] = await Promise.all([
                fetchTrapIceServers({
                  skypeToken: session.skypeToken,
                  region: session.region,
                  ...(session.selfMri.length > 0 ? { cacheKey: session.selfMri } : {}),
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
          });
        }),

      joinMeeting: (input) =>
        Effect.gen(function* () {
          if (isReadOnly) {
            return yield* new ReadOnlyModeError({ operation: "calls.joinMeeting" });
          }
          if (activeCall !== null || startingCall) {
            return yield* new InvalidInputError({
              reason: "A call is already active. Leave the current call before joining another.",
            });
          }
          const locator = parseTeamsMeetingLink(input.joinUrl);
          if (locator === null) {
            return yield* new InvalidInputError({
              reason: "Unsupported Microsoft Teams meeting join URL.",
            });
          }

          startingCall = true;
          return yield* Effect.tryPromise({
            try: async () => {
              try {
                const ownerClientId = input.clientId ?? null;
                const startedWithOwner =
                  ownerClientId !== null && activeSubscribers.has(ownerClientId);
                const ownerDisconnected = (): boolean =>
                  ownerClientId !== null &&
                  startedWithOwner &&
                  !activeSubscribers.has(ownerClientId);
                const api = await resolveTeamsApiClient(input.tenantId);
                const session = await api.ensureSession();
                const trouter = await ensureTrouterConnected(session);
                if (ownerDisconnected()) {
                  throw new Error("Client disconnected before join completed.");
                }
                const allocation = trouter.currentAllocation;
                if (allocation === null) {
                  throw new Error("Trouter allocation unavailable.");
                }

                const callId = NodeCrypto.randomUUID();
                const participantId = NodeCrypto.randomUUID();
                const mediaLegId = NodeCrypto.randomBytes(8).toString("hex").toUpperCase();
                const callHash = NodeCrypto.createHash("sha256")
                  .update(callId)
                  .digest("hex")
                  .slice(0, 8);
                const localParticipant: LocalParticipantIdentity = {
                  mri: session.selfMri,
                  displayName: displayNameFromUpn(session.upn),
                  endpointId: trouter.endpointId,
                  participantId,
                };
                const links = buildTrouterCallbackLinks(
                  allocation.surl,
                  localParticipant.endpointId,
                  callHash,
                );
                const ngcOffer = toNgcSdp({
                  sdp: input.sdpOffer,
                  audioOnly: input.audioOnly,
                });

                const call: ActiveLiveCallContext = {
                  callId,
                  ownerClientId,
                  participantId,
                  mediaLegId,
                  localParticipant,
                  links,
                  offerSdp: input.sdpOffer,
                  session,
                  leaveUrl: null,
                  endUrl: null,
                  renegotiationUrl: null,
                  pendingMediaAnswerUrl: null,
                  renegCounter: 0,
                };
                const snapshot = buildInitialSnapshot({
                  callId,
                  ownerClientId,
                  phase: "joining",
                  direction: "meeting",
                  title: input.title || "Teams Meeting",
                  conversationId: input.conversationId ?? locator.threadId,
                  joinUrl: input.joinUrl,
                  nowIso: new Date().toISOString(),
                  connected: false,
                  audioOnly: input.audioOnly,
                  ...(input.initialMuted !== undefined ? { initialMuted: input.initialMuted } : {}),
                  qualityPreset: input.qualityPreset,
                  selfMri: session.selfMri,
                  selfDisplayName: localParticipant.displayName,
                  dominantSpeakerMri: null,
                });
                activeCall = call;
                setSnapshotSync(snapshot);

                let result;
                try {
                  result = await joinTeamsMeeting({
                    skypeToken: session.skypeToken,
                    locator,
                    localParticipant,
                    trouterSurl: allocation.surl,
                    sdpOffer: ngcOffer,
                    callId,
                    mediaLegId,
                    modalities: input.audioOnly ? ["Audio"] : ["Audio", "Video"],
                    conversationServiceUrl: session.regionGtms.callingConversationServiceUrl,
                  });
                } catch (err) {
                  if (activeCall?.callId === callId) {
                    activeCall = null;
                    setSnapshotSync(null);
                  }
                  throw err;
                }

                if (activeCall !== call || ownerDisconnected()) {
                  call.leaveUrl = result.leaveUrl ?? call.leaveUrl;
                  if (activeCall === call) {
                    await leaveCallInternal(callId, "Client disconnected");
                  } else if (result.leaveUrl !== null) {
                    await leaveTeamsCall({
                      skypeToken: session.skypeToken,
                      leaveUrl: result.leaveUrl,
                      localParticipant,
                      participantId,
                      chainId: callId,
                      conversationServiceUrl: session.regionGtms.callingConversationServiceUrl,
                    }).catch(() => {});
                  }
                  throw new Error("Call ended before join completed.");
                }

                call.leaveUrl = result.leaveUrl ?? call.leaveUrl;
                if (result.callAcceptance !== null) {
                  handleCallAcceptance(call, result.callAcceptance);
                } else if (result.sdpAnswer !== null) {
                  handleCallAcceptance(call, {
                    mediaContent: { blob: result.sdpAnswer },
                  });
                }

                return getSnapshotSync() ?? snapshot;
              } finally {
                startingCall = false;
              }
            },
            catch: (cause) => toCallError("calls.joinMeeting", cause),
          });
        }),

      startOneToOne: (input) =>
        Effect.gen(function* () {
          if (isReadOnly) {
            return yield* new ReadOnlyModeError({ operation: "calls.startOneToOne" });
          }
          if (activeCall !== null || startingCall) {
            return yield* new InvalidInputError({
              reason: "A call is already active. Leave the current call before starting another.",
            });
          }
          startingCall = true;
          return yield* Effect.tryPromise({
            try: async () => {
              try {
                const ownerClientId = input.clientId ?? null;
                const startedWithOwner =
                  ownerClientId !== null && activeSubscribers.has(ownerClientId);
                const ownerDisconnected = (): boolean =>
                  ownerClientId !== null &&
                  startedWithOwner &&
                  !activeSubscribers.has(ownerClientId);
                const api = await resolveTeamsApiClient(input.tenantId);
                const session = await api.ensureSession();
                const trouter = await ensureTrouterConnected(session);
                if (ownerDisconnected()) {
                  throw new Error("Client disconnected before join completed.");
                }
                const allocation = trouter.currentAllocation;
                if (allocation === null) {
                  throw new Error("Trouter allocation unavailable.");
                }

                const callId = NodeCrypto.randomUUID();
                const participantId = NodeCrypto.randomUUID();
                const mediaLegId = NodeCrypto.randomBytes(8).toString("hex").toUpperCase();
                const callHash = NodeCrypto.createHash("sha256")
                  .update(callId)
                  .digest("hex")
                  .slice(0, 8);
                const localParticipant: LocalParticipantIdentity = {
                  mri: session.selfMri,
                  displayName: displayNameFromUpn(session.upn),
                  endpointId: trouter.endpointId,
                  participantId,
                };
                const links = buildTrouterCallbackLinks(
                  allocation.surl,
                  localParticipant.endpointId,
                  callHash,
                );
                const ngcOffer = toNgcSdp({
                  sdp: input.sdpOffer,
                  audioOnly: input.audioOnly,
                });

                const call: ActiveLiveCallContext = {
                  callId,
                  ownerClientId,
                  participantId,
                  mediaLegId,
                  localParticipant,
                  links,
                  offerSdp: input.sdpOffer,
                  session,
                  leaveUrl: null,
                  endUrl: null,
                  renegotiationUrl: null,
                  pendingMediaAnswerUrl: null,
                  renegCounter: 0,
                };
                const snapshot = buildInitialSnapshot({
                  callId,
                  ownerClientId,
                  phase: "ringing",
                  direction: "outgoing",
                  title: input.peerDisplayName || "Call",
                  conversationId: input.conversationId ?? null,
                  joinUrl: null,
                  nowIso: new Date().toISOString(),
                  connected: false,
                  audioOnly: input.audioOnly,
                  ...(input.initialMuted !== undefined ? { initialMuted: input.initialMuted } : {}),
                  qualityPreset: input.qualityPreset,
                  selfMri: session.selfMri,
                  selfDisplayName: localParticipant.displayName,
                  dominantSpeakerMri: null,
                  remoteParticipants: [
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
                });
                activeCall = call;
                setSnapshotSync(snapshot);

                let result;
                try {
                  result = await startOneToOneCall({
                    skypeToken: session.skypeToken,
                    peerMri: input.peerMri,
                    peerDisplayName: input.peerDisplayName,
                    ...(input.conversationId !== undefined
                      ? { threadId: input.conversationId }
                      : {}),
                    localParticipant,
                    trouterSurl: allocation.surl,
                    sdpOffer: ngcOffer,
                    callId,
                    mediaLegId,
                    modalities: input.audioOnly ? ["Audio"] : ["Audio", "Video"],
                    conversationServiceUrl: session.regionGtms.callingConversationServiceUrl,
                  });
                } catch (err) {
                  if (activeCall?.callId === callId) {
                    activeCall = null;
                    setSnapshotSync(null);
                  }
                  throw err;
                }

                if (activeCall !== call || ownerDisconnected()) {
                  call.leaveUrl = result.leaveUrl ?? call.leaveUrl;
                  if (activeCall === call) {
                    await leaveCallInternal(callId, "Client disconnected");
                  } else if (result.leaveUrl !== null) {
                    await leaveTeamsCall({
                      skypeToken: session.skypeToken,
                      leaveUrl: result.leaveUrl,
                      localParticipant,
                      participantId,
                      chainId: callId,
                      conversationServiceUrl: session.regionGtms.callingConversationServiceUrl,
                    }).catch(() => {});
                  }
                  throw new Error("Call ended before start completed.");
                }

                call.leaveUrl = result.leaveUrl ?? call.leaveUrl;
                if (result.callAcceptance !== null) {
                  handleCallAcceptance(call, result.callAcceptance);
                }

                return getSnapshotSync() ?? snapshot;
              } finally {
                startingCall = false;
              }
            },
            catch: (cause) => toCallError("calls.startOneToOne", cause),
          });
        }),

      sendRenegotiationAnswer: (input) =>
        Effect.tryPromise({
          try: async () => {
            const call = activeCall;
            if (call === null || call.callId !== input.callId) {
              throw new Error("No active call matches renegotiation answer.");
            }
            const targetUrl = call.pendingMediaAnswerUrl;
            if (targetUrl === null || targetUrl !== input.mediaAnswerUrl) {
              throw new Error("No matching server-issued media answer URL for this call.");
            }
            call.pendingMediaAnswerUrl = null;
            const ngcAnswer = toNgcSdp({ sdp: input.sdpAnswer });
            await postCallControlLink({
              skypeToken: call.session.skypeToken,
              url: targetUrl,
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
              throw new Error("Media renegotiation link is not available for this call.");
            }
            call.renegCounter += 1;
            const previousOfferSdp = call.offerSdp;
            call.offerSdp = input.sdpOffer;
            const ngcOffer = toNgcSdp({
              sdp: input.sdpOffer,
              audioOnly: input.audioOnly,
            });
            try {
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
            } catch (error) {
              if (call.offerSdp === input.sdpOffer) {
                call.offerSdp = previousOfferSdp;
              }
              throw error;
            }
            return { ok: true } as const;
          },
          catch: (cause) => toCallError("calls.sendRenegotiationOffer", cause),
        }),

      updateLocalState: (input) =>
        Effect.gen(function* () {
          const existing = yield* Ref.get(stateRef);
          if (existing === null || existing.callId !== input.callId) {
            return yield* new InvalidInputError({ reason: "No active call found." });
          }
          const updated = applyLocalState(existing, input);
          setSnapshotSync(updated);
          return updated;
        }),

      leave: (input) =>
        Effect.tryPromise({
          try: async () => {
            await leaveCallInternal(input.callId, "Ended by user");
            return { left: true } as const;
          },
          catch: (cause) => toCallError("calls.leave", cause),
        }),
    });
  }),
);
