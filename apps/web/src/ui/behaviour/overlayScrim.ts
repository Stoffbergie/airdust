import { useId, useLayoutEffect, useState, useSyncExternalStore } from "react";

interface OpenDialog {
  readonly id: string;
  readonly isInstant: boolean;
}

interface ScrimState {
  /** The dialogs on screen, the one in front last. */
  readonly openDialogs: ReadonlyArray<OpenDialog>;
  readonly isInstant: boolean;
}

let scrim: ScrimState = { openDialogs: [], isInstant: false };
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

function findFrontDialog(): Element {
  return (
    [...document.querySelectorAll(`[role="dialog"][aria-modal="true"]`)].at(-1) ?? document.body
  );
}

/** Whether a dialog covers the app. */
export function isDialogOpen(): boolean {
  return findFrontDialog() !== document.body;
}

/** Announces a dialog that dims the app itself, for whoever follows the one in front. */
export function useOwnBackdrop(): void {
  useLayoutEffect(() => {
    updateScrim({ ...scrim });
    return () => updateScrim({ ...scrim });
  }, []);
}

/** The dialog in front, or else the page. What is outside that dialog takes no clicks or keys. */
export function useFrontDialog(): Element {
  useOverlayScrim();
  return useSyncExternalStore(subscribe, findFrontDialog);
}

/**
 * Dims the app while a dialog is open. Says how the dialog appears: at once when it takes over from
 * another one, or when it never animates. A dialog in front of another one dims that one itself.
 */
export function useDimmedApp(isInstant: boolean) {
  const id = useId();
  const [isTakingOver] = useState(() => scrim.openDialogs.length > 0);
  useLayoutEffect(() => {
    updateScrim({ openDialogs: [...scrim.openDialogs, { id, isInstant }], isInstant });
    return () => {
      const openDialogs = scrim.openDialogs.filter((dialog) => dialog.id !== id);
      updateScrim({ openDialogs, isInstant: openDialogs.at(-1)?.isInstant ?? isInstant });
    };
  }, [id, isInstant]);
  const isInFront = useOverlayScrim().openDialogs.findIndex((dialog) => dialog.id === id) > 0;
  return { appearsAtOnce: isInstant || isTakingOver, isInFront };
}
