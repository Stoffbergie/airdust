import { useLayoutEffect, useState, useSyncExternalStore } from "react";

interface ScrimState {
  readonly openDialogs: number;
  readonly isInstant: boolean;
}

let scrim: ScrimState = { openDialogs: 0, isInstant: false };
const listeners = new Set<() => void>();

function updateScrim(next: ScrimState): void {
  scrim = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The dimming behind every dialog, kept in one place so it holds while one replaces another. */
export function useOverlayScrim(): ScrimState {
  return useSyncExternalStore(subscribe, () => scrim);
}

/**
 * Dims the app while a dialog is open. Says how the dialog appears: at once when it takes over from
 * another one, or when it never animates.
 */
export function useDimmedApp(isInstant: boolean): { readonly appearsAtOnce: boolean } {
  const [isTakingOver] = useState(() => scrim.openDialogs > 0);
  useLayoutEffect(() => {
    updateScrim({ openDialogs: scrim.openDialogs + 1, isInstant });
    return () => updateScrim({ ...scrim, openDialogs: scrim.openDialogs - 1 });
  }, [isInstant]);
  return { appearsAtOnce: isInstant || isTakingOver };
}
