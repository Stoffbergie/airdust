import { type RefObject, useEffect, useState } from "react";

/** Scrolling past a file does not read it. */
const REST_MS = 100;
const NEAR_VIEW = { scrollMargin: "600px 0px" };

/** Calls `onRest` when an element stays near what is on screen for a moment, after `waitMs`. */
export function watchNearView(element: Element, onRest: () => void, waitMs: number): () => void {
  let timer = window.setTimeout(() => observer.observe(element), waitMs);
  const observer = new IntersectionObserver((entries) => {
    window.clearTimeout(timer);
    if (entries.at(-1)?.isIntersecting === true) timer = window.setTimeout(onRest, REST_MS);
  }, NEAR_VIEW);
  return () => {
    observer.disconnect();
    window.clearTimeout(timer);
  };
}

/** Whether an element came to rest near what is on screen, from which moment on it stays true. */
export function useWasNearView(ref: RefObject<Element | null>): boolean {
  const [wasNear, setWasNear] = useState(false);
  useEffect(() => {
    if (wasNear || ref.current === null) return;
    return watchNearView(ref.current, () => setWasNear(true), 0);
  }, [ref, wasNear]);
  return wasNear;
}
