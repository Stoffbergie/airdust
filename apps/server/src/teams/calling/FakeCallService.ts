// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalDateInEffect:off effectFnOpportunity:off -- Deterministic fake CallService for local UI development and testing.
import * as NodeCrypto from "node:crypto";

import { InvalidInputError, type CallSignalEvent, type CallSnapshot } from "@teamdust/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";

import { applyLocalState, buildInitialSnapshot, CallService } from "./CallService.ts";

export const layer = Layer.effect(
  CallService,
  Effect.gen(function* () {
    const stateRef = yield* Ref.make<CallSnapshot | null>(null);
    const eventsHub = yield* PubSub.unbounded<CallSignalEvent>();
    let subscriberCount = 0;

    const setSnapshot = (snapshot: CallSnapshot | null) =>
      Effect.gen(function* () {
        yield* Ref.set(stateRef, snapshot);
        yield* PubSub.publish(eventsHub, { _tag: "StateChanged", snapshot });
      });

    return CallService.of({
      getState: Ref.get(stateRef),
      subscribe: Stream.unwrap(
        Effect.acquireRelease(
          Effect.sync(() => {
            subscriberCount += 1;
          }),
          () =>
            Effect.gen(function* () {
              subscriberCount = Math.max(0, subscriberCount - 1);
              if (subscriberCount === 0) {
                const current = yield* Ref.get(stateRef);
                if (current !== null) {
                  yield* setSnapshot(null);
                  yield* PubSub.publish(eventsHub, {
                    _tag: "CallEnded",
                    callId: current.callId,
                    reason: "Client disconnected",
                  });
                }
              }
            }),
        ).pipe(
          Effect.as(
            Stream.fromEffect(Ref.get(stateRef)).pipe(
              Stream.map((snapshot): CallSignalEvent => ({ _tag: "StateChanged", snapshot })),
              Stream.concat(Stream.fromPubSub(eventsHub)),
            ),
          ),
        ),
      ),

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
            phase: "connected",
            direction: "meeting",
            title: input.title || "Teamdust Meeting",
            conversationId: input.conversationId ?? null,
            joinUrl: input.joinUrl,
            nowIso: new Date().toISOString(),
            connected: true,
            audioOnly: input.audioOnly,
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
            phase: "connected",
            direction: "outgoing",
            title: input.peerDisplayName || "Direct Call",
            conversationId: input.conversationId ?? null,
            joinUrl: null,
            nowIso: new Date().toISOString(),
            connected: true,
            audioOnly: input.audioOnly,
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
