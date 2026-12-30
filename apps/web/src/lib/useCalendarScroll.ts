import { useLayoutEffect, useRef } from "react";

/** The part of the grid that stays in sight above the current time. */
const SHARE_ABOVE_NOW = 1 / 3;

interface OpeningPlace {
  readonly periodKey: string;
  readonly firstEventPx: number;
  /** Where the current time stands, when the shown period has today in it. */
  readonly nowPx: number | undefined;
  readonly hasEvents: boolean;
}

/**
 * Opens each shown period once: at the current time when today is in it, and otherwise at its first
 * event, past anything running on from the night before. A period without events yet waits there
 * for the first ones. After that, events that come, go or are hidden leave the position alone.
 */
export function useCalendarScroll({ periodKey, firstEventPx, nowPx, hasEvents }: OpeningPlace) {
  const ref = useRef<HTMLDivElement>(null);
  const opened = useRef({ periodKey: "", hasEvents: false, scrollTop: 0 });
  useLayoutEffect(() => {
    const grid = ref.current;
    if (grid === null) return;
    const last = opened.current;
    const isFirstLoad = hasEvents && !last.hasEvents && grid.scrollTop === last.scrollTop;
    if (last.periodKey === periodKey && !isFirstLoad) return;
    const top = nowPx === undefined ? firstEventPx : nowPx - grid.clientHeight * SHARE_ABOVE_NOW;
    grid.scrollTo({ top });
    opened.current = { periodKey, hasEvents, scrollTop: grid.scrollTop };
  }, [periodKey, firstEventPx, nowPx, hasEvents]);
  return ref;
}
