import { LocalAccessError } from "@teamdust/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

export interface UndoRecord {
  readonly id: string;
  readonly connectionId: string;
  readonly description: string;
  readonly expiresAtMs: number;
  readonly revert: Effect.Effect<unknown, LocalAccessError>;
}

const UNDO_TTL_MS = 10 * 60 * 1000;
const MAX_UNDOS = 64;

export class LocalUndos extends Context.Service<
  LocalUndos,
  {
    readonly register: (
      connectionId: string,
      description: string,
      revert: Effect.Effect<unknown, LocalAccessError>,
    ) => Effect.Effect<string>;
    readonly run: (
      connectionId: string,
      undoId: string,
    ) => Effect.Effect<{ readonly undone: string }, LocalAccessError>;
  }
>()("@teamdust/server/localAccess/LocalUndos") {}

export const layer = Layer.effect(
  LocalUndos,
  Effect.gen(function* () {
    const recordsRef = yield* Ref.make<ReadonlyArray<UndoRecord>>([]);
    const seqRef = yield* Ref.make(0);

    return LocalUndos.of({
      register: Effect.fn("LocalUndos.register")(function* (connectionId, description, revert) {
        const now = yield* Clock.currentTimeMillis;
        const seq = yield* Ref.updateAndGet(seqRef, (n) => n + 1);
        const id = `u_${seq}`;
        const record: UndoRecord = {
          id,
          connectionId,
          description,
          expiresAtMs: now + UNDO_TTL_MS,
          revert,
        };
        yield* Ref.update(recordsRef, (prev) =>
          [record, ...prev.filter((item) => item.expiresAtMs > now)].slice(0, MAX_UNDOS),
        );
        return id;
      }),

      run: Effect.fn("LocalUndos.run")(function* (connectionId, undoId) {
        const now = yield* Clock.currentTimeMillis;
        const records = yield* Ref.get(recordsRef);
        const target = records.find(
          (item) =>
            item.id === undoId && item.connectionId === connectionId && item.expiresAtMs > now,
        );
        if (target === undefined) {
          return yield* new LocalAccessError({
            code: "notFound",
            detail: `Undo id ${undoId} was not found or has expired.`,
            next: "Undo ids stay valid for 10 minutes for the connection that created them.",
          });
        }
        yield* Ref.update(recordsRef, (prev) => prev.filter((item) => item.id !== undoId));
        yield* target.revert;
        return { undone: target.description };
      }),
    });
  }),
);
