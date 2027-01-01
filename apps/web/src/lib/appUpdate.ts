import { useSyncExternalStore } from "react";

import {
  type DesktopRestartAnswer,
  type DesktopUpdate,
  followDesktopUpdate,
  restartDesktopToUpdate,
} from "./desktopHost.ts";
import { isAnyDraftBusy } from "./draftActivity.ts";

interface AppUpdate {
  readonly update: DesktopUpdate | undefined;
  /** What came of the last press, until there is another one. */
  readonly answer: DesktopRestartAnswer | undefined;
}

let state: AppUpdate = { update: undefined, answer: undefined };
const listeners = new Set<() => void>();
let stopFollowing: (() => void) | undefined;

function setState(next: AppUpdate): void {
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  stopFollowing ??= followDesktopUpdate((update) => setState({ ...state, update }));
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    stopFollowing?.();
    stopFollowing = undefined;
  };
}

/** The newer version that is known, and how the last try to restart into it went. */
export function useAppUpdate(): AppUpdate {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => state,
  );
}

/** Restarts into the newer version, unless a message or a file is still on its way. */
export async function restartToUpdate(): Promise<void> {
  setState({ ...state, answer: undefined });
  const answer = isAnyDraftBusy() ? "unsent" : await restartDesktopToUpdate();
  setState({ ...state, answer });
}
