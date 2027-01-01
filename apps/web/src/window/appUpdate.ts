import { useSyncExternalStore } from "react";

import { isAnyDraftBusy } from "../modules/writing/drafts/draftActivity.ts";
import { isAnyStorageRefused } from "../modules/writing/drafts/draftStorage.ts";
import {
  checkDesktopUpdate,
  type DesktopRestartAnswer,
  type DesktopUpdate,
  followDesktopUpdate,
  restartDesktopToUpdate,
} from "./desktopHost.ts";

type RestartAnswer = DesktopRestartAnswer | "unsaved";

interface AppUpdate {
  readonly update: DesktopUpdate | undefined;
  /** What came of the last press, until there is another one. */
  readonly answer: RestartAnswer | undefined;
  readonly isRestarting: boolean;
}

let state: AppUpdate = { update: undefined, answer: undefined, isRestarting: false };
const listeners = new Set<() => void>();
let stopFollowing: (() => void) | undefined;

function setState(next: AppUpdate): void {
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  stopFollowing ??= followDesktopUpdate((update) => {
    const answer = update === undefined ? state.answer : undefined;
    setState({ ...state, update, answer });
  });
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

function findReasonToWait(): RestartAnswer | undefined {
  if (isAnyDraftBusy()) return "unsent";
  if (isAnyStorageRefused()) return "unsaved";
  return undefined;
}

/** Looks for drafts again after the slow check, as people can go on writing during it. */
async function tryRestart(): Promise<RestartAnswer> {
  const reason = findReasonToWait();
  if (reason !== undefined) return reason;
  if (!(await checkDesktopUpdate())) return "failed";
  return findReasonToWait() ?? (await restartDesktopToUpdate());
}

/** Restarts into the newer version, unless a message, a file or a draft would be lost. */
export async function restartToUpdate(): Promise<void> {
  if (state.isRestarting) return;
  setState({ ...state, isRestarting: true, answer: undefined });
  const answer = await tryRestart().catch((): RestartAnswer => "failed");
  setState({ ...state, isRestarting: false, answer });
}
