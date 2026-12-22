import { useSyncExternalStore } from "react";

const WIDE_WINDOW = "(min-width: 1080px)";

function subscribe(onChange: () => void): () => void {
  const query = window.matchMedia(WIDE_WINDOW);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/** Whether a side pane fits next to a conversation without squeezing it. */
export function useIsWideWindow(): boolean {
  return useSyncExternalStore(subscribe, () => window.matchMedia(WIDE_WINDOW).matches);
}
