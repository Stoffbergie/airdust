import { useSyncExternalStore } from "react";

let offline = false;
const listeners = new Set<() => void>();

/** Updates the shared offline flag from the latest daemon snapshot. */
export function setOfflineState(next: boolean): void {
  if (offline === next) return;
  offline = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Returns whether Airdust is currently offline. */
export function useIsOffline(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => offline,
    () => false,
  );
}
