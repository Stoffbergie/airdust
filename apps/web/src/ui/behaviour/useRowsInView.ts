import { type RefObject, useCallback, useRef, useSyncExternalStore } from "react";

export const ROW_HEIGHT = 52;
/** The distance from the top of one list row to the top of the next. */
export const LINE_HEIGHT = 54;

/** The part of a scrolled list to render, in pixels from its top. It reaches past what is on screen. */
export interface RowsInView {
  readonly top: number;
  readonly bottom: number;
}

const STEP = 400;

function rowsAround(scrollTop: number, height: number): RowsInView {
  return {
    top: (Math.floor(scrollTop / STEP) - 1) * STEP,
    bottom: (Math.ceil((scrollTop + height) / STEP) + 1) * STEP,
  };
}

/** Follows which part of a long list is near the screen, in steps so most scrolling renders nothing. */
export function useRowsInView(listRef: RefObject<HTMLElement | null>, startsAt = 0): RowsInView {
  const inView = useRef<RowsInView>(undefined);
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = listRef.current;
      if (list === null) return () => undefined;
      const read = () => {
        const next = rowsAround(list.scrollTop, list.clientHeight);
        const { current } = inView;
        if (current?.top === next.top && current.bottom === next.bottom) return;
        inView.current = next;
        onChange();
      };
      const resizes = new ResizeObserver(read);
      resizes.observe(list);
      list.addEventListener("scroll", read, { passive: true });
      return () => {
        resizes.disconnect();
        list.removeEventListener("scroll", read);
      };
    },
    [listRef],
  );
  return useSyncExternalStore(
    subscribe,
    () => (inView.current ??= rowsAround(startsAt, window.innerHeight)),
  );
}
