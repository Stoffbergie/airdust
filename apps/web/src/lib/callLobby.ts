import { useSyncExternalStore } from "react";

/** A call the reader is about to join. */
export interface LobbyCall {
  /** The event in the calendar, unless the call comes from a link in a text. */
  readonly eventId?: string | undefined;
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

/** Whether the screen before a call is currently open. */
export function isCallLobbyOpen(): boolean {
  return shownCall !== null;
}

/**
 * Whether two are the same call. Every time of a meeting that repeats has the same link, and a link
 * in a text does not say which time it is about.
 */
export function isSameCall(one: LobbyCall, other: LobbyCall): boolean {
  if (one.joinUrl !== other.joinUrl) return false;
  return one.eventId === undefined || other.eventId === undefined || one.eventId === other.eventId;
}

/** Whether this call is the one on screen, before it or during it. */
export function isCallShown(call: LobbyCall): boolean {
  return shownCall !== null && isSameCall(shownCall, call);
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
    if (!isFocusFree) return;
    if (opener instanceof HTMLElement && opener.isConnected) {
      opener.focus();
      return;
    }
    const main = document.querySelector<HTMLElement>("main");
    if (main !== null) {
      if (!main.hasAttribute("tabindex")) main.tabIndex = -1;
      main.focus({ preventScroll: true });
    }
  });
}

export function useCallLobby(): LobbyCall | null {
  return useSyncExternalStore(subscribe, () => shownCall);
}
