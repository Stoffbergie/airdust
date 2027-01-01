import { useSyncExternalStore } from "react";

function subscribeToFocus(onChange: () => void): () => void {
  window.addEventListener("focus", onChange);
  window.addEventListener("blur", onChange);
  return () => {
    window.removeEventListener("focus", onChange);
    window.removeEventListener("blur", onChange);
  };
}

/** Whether the person is in this window, and not in another app or tab. */
export function useWindowFocus(): boolean {
  return useSyncExternalStore(subscribeToFocus, () => document.hasFocus());
}
