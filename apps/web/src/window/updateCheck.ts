import { useSyncExternalStore } from "react";

import { checkDesktopForUpdates, type DesktopUpdateCheckResult } from "./desktopHost.ts";

interface UpdateCheckState {
  readonly isChecking: boolean;
  readonly result: DesktopUpdateCheckResult | undefined;
}

let state: UpdateCheckState = { isChecking: false, result: undefined };
const listeners = new Set<() => void>();

function setState(next: UpdateCheckState): void {
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** What came of looking for a newer version by hand. */
export function useUpdateCheck(): UpdateCheckState {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => state,
  );
}

export function runUpdateCheck(version: string): void {
  if (state.isChecking) return;
  setState({ isChecking: true, result: state.result });
  void checkDesktopForUpdates(version)
    .catch((): DesktopUpdateCheckResult => ({ status: "error", currentVersion: version }))
    .then((result) => setState({ isChecking: false, result }));
}
