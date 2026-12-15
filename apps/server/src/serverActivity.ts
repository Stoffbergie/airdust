import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

export class ServerActivity extends Context.Service<
  ServerActivity,
  {
    readonly track: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
    readonly idleMillis: Effect.Effect<number>;
  }
>()("@teamdust/server/serverActivity") {}

export const layer = Layer.effect(
  ServerActivity,
  Effect.gen(function* () {
    const startedAt = yield* Clock.currentTimeMillis;
    const lastActiveRef = yield* Ref.make(startedAt);
    const inFlightRef = yield* Ref.make(0);

    const touch = Clock.currentTimeMillis.pipe(
      Effect.flatMap((now) => Ref.set(lastActiveRef, now)),
    );

    const track = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
      Effect.acquireUseRelease(
        Ref.update(inFlightRef, (count) => count + 1).pipe(Effect.andThen(touch)),
        () => effect,
        () =>
          Ref.update(inFlightRef, (count) => Math.max(0, count - 1)).pipe(Effect.andThen(touch)),
      );

    const idleMillis = Effect.gen(function* () {
      const activeCount = yield* Ref.get(inFlightRef);
      if (activeCount > 0) return 0;
      const now = yield* Clock.currentTimeMillis;
      const last = yield* Ref.get(lastActiveRef);
      return Math.max(0, now - last);
    });

    return ServerActivity.of({ track, idleMillis });
  }),
);
