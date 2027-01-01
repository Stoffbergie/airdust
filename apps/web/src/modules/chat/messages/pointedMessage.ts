import { useSyncExternalStore } from "react";

let pointedId: string | undefined;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Points at the message a quote repeats, for as long as the pointer or keyboard is on the quote. */
export function pointAtMessage(messageId: string | undefined): void {
  if (pointedId === messageId) return;
  pointedId = messageId;
  for (const listener of listeners) listener();
}

/** Stops pointing at a message, unless another one is pointed at by now. */
export function stopPointingAt(messageId: string | undefined): void {
  if (pointedId === messageId) pointAtMessage(undefined);
}

export function useIsPointedAt(messageId: string): boolean {
  return useSyncExternalStore(subscribe, () => pointedId === messageId);
}
