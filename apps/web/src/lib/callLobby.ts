import { useSyncExternalStore } from "react";

/** A call the reader is about to join. */
export interface LobbyCall {
  readonly eventId: string;
  readonly title: string;
  readonly joinUrl: string;
}

let shownCall: LobbyCall | null = null;
let opener: Element | null = null;
const listeners = new Set<() => void>();

function show(call: LobbyCall | null): void {
  shownCall = call;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Shows the screen before a call. Every Join in the app goes through it. */
export function openCallLobby(call: LobbyCall): void {
  opener = document.activeElement;
  show(call);
}

/** Leaves the screen before a call, and gives focus back to the Join that opened it. */
export function closeCallLobby(): void {
  if (shownCall === null) return;
  show(null);
  requestAnimationFrame(() => {
    const isFocusFree = document.activeElement === null || document.activeElement === document.body;
    if (isFocusFree && opener instanceof HTMLElement) opener.focus();
  });
}

export function useCallLobby(): LobbyCall | null {
  return useSyncExternalStore(subscribe, () => shownCall);
}
