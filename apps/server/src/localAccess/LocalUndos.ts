import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

import { LocalAccessError, type LocalConnection } from "@teamdust/contracts";

export interface UndoRecord {
  readonly id: string;
  readonly connectionId: string;
  readonly tenantId?: string;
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
      tenantId?: string,
    ) => Effect.Effect<string>;
    readonly run: (
      connection: LocalConnection,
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
      register: Effect.fn("LocalUndos.register")(
        function* (connectionId, description, revert, tenantId) {
          const now = yield* Clock.currentTimeMillis;
          const seq = yield* Ref.updateAndGet(seqRef, (n) => n + 1);
          const id = `u_${seq}`;
          const record: UndoRecord = {
            id,
            connectionId,
            ...(tenantId !== undefined ? { tenantId } : {}),
            description,
            expiresAtMs: now + UNDO_TTL_MS,
            revert,
          };
          yield* Ref.update(recordsRef, (prev) =>
            [record, ...prev.filter((item) => item.expiresAtMs > now)].slice(0, MAX_UNDOS),
          );
          return id;
        },
      ),

      run: Effect.fn("LocalUndos.run")(function* (connection, undoId) {
        const now = yield* Clock.currentTimeMillis;
        const records = yield* Ref.get(recordsRef);
        const target = records.find(
          (item) =>
            item.id === undoId && item.connectionId === connection.id && item.expiresAtMs > now,
        );
        if (target === undefined) {
          return yield* new LocalAccessError({
            code: "notFound",
            detail: `Undo id ${undoId} was not found or has expired.`,
            next: "Undo ids stay valid for 10 minutes for the connection that created them.",
          });
        }
        const allowedTenants = connection.allowedTenants;
        if (
          target.tenantId !== undefined &&
          allowedTenants !== undefined &&
          allowedTenants.length > 0 &&
          !allowedTenants.includes(target.tenantId)
        ) {
          return yield* new LocalAccessError({
            code: "notPermitted",
            detail: `Connection "${connection.name}" is not permitted to undo changes in tenant "${target.tenantId}".`,
            next: "Use one of this connection's allowed tenants or update its allowedTenants.",
          });
        }
        yield* Ref.update(recordsRef, (prev) => prev.filter((item) => item.id !== undoId));
        yield* target.revert;
        return { undone: target.description };
      }),
    });
  }),
);
