import { type RefObject, useLayoutEffect, useRef, useState } from "react";

const EASING = "cubic-bezier(.3,0,.1,1)";
const OPEN_MS = 170;
const CLOSE_MS = 140;
/** The search icon in the corner, where the box comes out of and goes back into. */
const AT_ICON = "inset(0 34px 0 calc(100% - 64px) round 9px)";
const WHOLE = "inset(0 round 9px)";
const FILTERS_HEIGHT_PX = 36;

interface SearchElements {
  readonly boxRef: RefObject<HTMLElement | null>;
  readonly listRef: RefObject<HTMLElement | null>;
}

function slideList(list: HTMLElement | null, fromPx: number, duration: number): void {
  list?.animate([{ transform: `translateY(${String(fromPx)}px)` }, { transform: "none" }], {
    duration,
    easing: EASING,
  });
}

/**
 * Has the search box grow out of the search icon while the list goes down to make room, and both go
 * back faster. Returns whether the box is still on screen.
 */
export function useSearchMotion(isOpen: boolean, { boxRef, listRef }: SearchElements): boolean {
  const [isBoxShown, setIsBoxShown] = useState(isOpen);
  const wasOpen = useRef(isOpen);
  if (isOpen && !isBoxShown) setIsBoxShown(true);
  useLayoutEffect(() => {
    if (wasOpen.current === isOpen) return;
    wasOpen.current = isOpen;
    const box = boxRef.current;
    if (box === null) return;
    const isInstant = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (isOpen && isInstant) return;
    if (isOpen) {
      box.animate(
        [
          { clipPath: AT_ICON, opacity: 0 },
          { opacity: 1, offset: 0.35 },
          { clipPath: WHOLE, opacity: 1 },
        ],
        { duration: OPEN_MS, easing: EASING },
      );
      slideList(listRef.current, -FILTERS_HEIGHT_PX, OPEN_MS);
      return;
    }
    if (!isInstant) slideList(listRef.current, FILTERS_HEIGHT_PX, CLOSE_MS);
    const leaving = box.animate(
      [
        { clipPath: WHOLE, opacity: 1 },
        { opacity: 1, offset: 0.5 },
        { clipPath: AT_ICON, opacity: 0 },
      ],
      { duration: isInstant ? 0 : CLOSE_MS, easing: EASING, fill: "forwards" },
    );
    leaving.onfinish = () => setIsBoxShown(false);
    return () => leaving.cancel();
  }, [isOpen, boxRef, listRef]);
  return isOpen || isBoxShown;
}
