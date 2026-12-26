import { type RefObject, useEffect, useState } from "react";

const READ_AHEAD = "1000px 0px";

/** Whether an element is near what is on screen of the list around it, and whether it ever was. */
export function useNearView(
  ref: RefObject<HTMLElement | null>,
  viewportRef: RefObject<HTMLElement | null>,
): { readonly isNear: boolean; readonly wasNear: boolean } {
  const [isNear, setIsNear] = useState(false);
  const [wasNear, setWasNear] = useState(false);
  if (isNear && !wasNear) setWasNear(true);
  useEffect(() => {
    if (ref.current === null) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const latest = entries.at(-1);
        if (latest !== undefined) setIsNear(latest.isIntersecting);
      },
      { root: viewportRef.current, rootMargin: READ_AHEAD },
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [ref, viewportRef]);
  return { isNear, wasNear };
}
