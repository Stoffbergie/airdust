// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalDateInEffect:off effectFnOpportunity:off -- Deterministic fake CallService for local UI development and testing.
import * as NodeCrypto from "node:crypto";

import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";

import { InvalidInputError, type CallSignalEvent, type CallSnapshot } from "@teamdust/contracts";

import {
  applyLocalState,
  buildInitialSnapshot,
  CallService,
  createCallSubscriptionStream,
} from "./CallService.ts";

export const layer = Layer.effect(
  CallService,
  Effect.gen(function* () {
    const stateRef = yield* Ref.make<CallSnapshot | null>(null);
    const eventsHub = yield* PubSub.unbounded<CallSignalEvent>();
    const activeSubscribers = new Map<string, number>();
    let activeCallOwnerClientId: string | null = null;

    const setSnapshot = (snapshot: CallSnapshot | null) =>
      Effect.gen(function* () {
        yield* Ref.set(stateRef, snapshot);
        yield* PubSub.publish(eventsHub, { _tag: "StateChanged", snapshot });
      });

    return CallService.of({
      getState: Ref.get(stateRef),
      subscribe: (input) =>
        createCallSubscriptionStream({
          clientId: input.clientId,
          activeSubscribers,
          stateRef,
          eventsHub,
          onClientDisconnected: (clientId) =>
            Effect.gen(function* () {
              if (activeCallOwnerClientId !== clientId) return;
              const current = yield* Ref.get(stateRef);
              activeCallOwnerClientId = null;
              if (current !== null) {
                yield* setSnapshot(null);
                yield* PubSub.publish(eventsHub, {
                  _tag: "CallEnded",
                  callId: current.callId,
                  reason: "Client disconnected",
                });
              }
            }),
        }),

      prepareMedia: () =>
        Effect.succeed({
          iceServers: [],
          region: "fake",
          mode: "fake",
        }),

      joinMeeting: (input) =>
        Effect.gen(function* () {
          const existing = yield* Ref.get(stateRef);
          if (existing !== null) {
            return yield* new InvalidInputError({
              reason: "A call is already active. Leave the current call before joining another.",
            });
          }
          const snapshot = buildInitialSnapshot({
            callId: NodeCrypto.randomUUID(),
            ownerClientId: input.clientId ?? null,
            phase: "connected",
            direction: "meeting",
            title: input.title || "Teamdust Meeting",
            conversationId: input.conversationId ?? null,
            joinUrl: input.joinUrl,
            nowIso: new Date().toISOString(),
            connected: true,
            audioOnly: input.audioOnly,
            ...(input.initialMuted !== undefined ? { initialMuted: input.initialMuted } : {}),
            qualityPreset: input.qualityPreset,
            selfMri: "8:orgid:dirk-self",
            selfDisplayName: "Dirk Beukes",
            dominantSpeakerMri: "8:orgid:maya-lin",
            remoteParticipants: [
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
          });
          activeCallOwnerClientId = input.clientId ?? null;
          yield* setSnapshot(snapshot);
          return snapshot;
        }),

      startOneToOne: (input) =>
        Effect.gen(function* () {
          const existing = yield* Ref.get(stateRef);
          if (existing !== null) {
            return yield* new InvalidInputError({
              reason: "A call is already active. Leave the current call before starting another.",
            });
          }
          const snapshot = buildInitialSnapshot({
            callId: NodeCrypto.randomUUID(),
            ownerClientId: input.clientId ?? null,
            phase: "connected",
            direction: "outgoing",
            title: input.peerDisplayName || "Direct Call",
            conversationId: input.conversationId ?? null,
            joinUrl: null,
            nowIso: new Date().toISOString(),
            connected: true,
            audioOnly: input.audioOnly,
            ...(input.initialMuted !== undefined ? { initialMuted: input.initialMuted } : {}),
            qualityPreset: input.qualityPreset,
            selfMri: "8:orgid:dirk-self",
            selfDisplayName: "Dirk Beukes",
            dominantSpeakerMri: input.peerMri,
            remoteParticipants: [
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
          });
          activeCallOwnerClientId = input.clientId ?? null;
          yield* setSnapshot(snapshot);
          return snapshot;
        }),

      sendRenegotiationAnswer: () => Effect.succeed({ ok: true } as const),
      sendRenegotiationOffer: () => Effect.succeed({ ok: true } as const),

      updateLocalState: (input) =>
        Effect.gen(function* () {
          const existing = yield* Ref.get(stateRef);
          if (existing === null || existing.callId !== input.callId) {
            return yield* new InvalidInputError({ reason: "No active call found." });
          }
          const updated = applyLocalState(existing, input);
          yield* setSnapshot(updated);
          return updated;
        }),

      leave: (input) =>
        Effect.gen(function* () {
          const existing = yield* Ref.get(stateRef);
          if (
            input.callId !== undefined &&
            (existing === null || existing.callId !== input.callId)
          ) {
            return { left: true } as const;
          }
          const callId = input.callId ?? existing?.callId ?? "none";
          activeCallOwnerClientId = null;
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
