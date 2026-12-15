import * as Effect from "effect/Effect";
import type * as Exit from "effect/Exit";
import { Atom, AtomRegistry } from "effect/reactivity";

import { appAtomRegistry } from "./atomRegistry.ts";
import * as TeamdustClient from "./client.ts";

export const teamdustRuntime = Atom.runtime(TeamdustClient.layer);

appAtomRegistry.mount(teamdustRuntime);

/** Runs one RPC effect against this window's local Teamdust server. */
export function runTeamdust<A, E>(
  effect: Effect.Effect<A, E, TeamdustClient.TeamdustClient>,
  options?: { readonly signal?: AbortSignal },
): Promise<Exit.Exit<A, E | TeamdustClient.MissingConnectionError>> {
  const program = AtomRegistry.getResult(appAtomRegistry, teamdustRuntime, {
    suspendOnWaiting: true,
  }).pipe(Effect.flatMap((context) => Effect.provideContext(effect, context)));
  return Effect.runPromiseExit(program, options);
}
