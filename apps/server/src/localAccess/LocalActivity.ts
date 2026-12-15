import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

import type { LocalActivityEntry } from "@teamdust/contracts";

const MAX_ACTIVITY_ENTRIES = 200;

export class LocalActivity extends Context.Service<
  LocalActivity,
  {
    readonly record: (entry: Omit<LocalActivityEntry, "id">) => Effect.Effect<void>;
    readonly list: Effect.Effect<ReadonlyArray<LocalActivityEntry>>;
  }
>()("@teamdust/server/localAccess/LocalActivity") {}

export const layer = Layer.effect(
  LocalActivity,
  Effect.gen(function* () {
    const entriesRef = yield* Ref.make<ReadonlyArray<LocalActivityEntry>>([]);
    const seqRef = yield* Ref.make(0);

    return LocalActivity.of({
      record: Effect.fn("LocalActivity.record")(function* (entry) {
        const seq = yield* Ref.updateAndGet(seqRef, (n) => n + 1);
        const item: LocalActivityEntry = { ...entry, id: `act_${seq}` };
        yield* Ref.update(entriesRef, (prev) => [item, ...prev].slice(0, MAX_ACTIVITY_ENTRIES));
      }),
      list: Ref.get(entriesRef),
    });
  }),
);
