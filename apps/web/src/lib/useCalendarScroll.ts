import { useLayoutEffect, useRef } from "react";

/**
 * Opens each shown period once, at its first event and past anything running on from the night
 * before. A period without events yet waits at its usual hour for the first ones. After that,
 * events that come, go or are hidden leave the position alone.
 */
export function useCalendarScroll(periodKey: string, topPx: number, hasEvents: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const opened = useRef({ periodKey: "", hasEvents: false, scrollTop: 0 });
  useLayoutEffect(() => {
    const grid = ref.current;
    if (grid === null) return;
    const last = opened.current;
    const isFirstLoad = hasEvents && !last.hasEvents && grid.scrollTop === last.scrollTop;
    if (last.periodKey === periodKey && !isFirstLoad) return;
    grid.scrollTo({ top: topPx });
    opened.current = { periodKey, hasEvents, scrollTop: grid.scrollTop };
  }, [periodKey, topPx, hasEvents]);
  return ref;
}
