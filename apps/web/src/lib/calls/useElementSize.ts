import { type RefObject, useEffect, useRef, useState } from "react";

import type { Size } from "./fitTiles.ts";

const NOTHING: Size = { width: 0, height: 0 };

/** Follows how much room the element with this ref has inside its padding. */
export function useElementSize(): readonly [RefObject<HTMLDivElement | null>, Size] {
  const elementRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(NOTHING);
  useEffect(() => {
    if (elementRef.current === null) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry === undefined) return;
      const { width, height } = entry.contentRect;
      setSize({ width, height });
    });
    observer.observe(elementRef.current);
    return () => observer.disconnect();
  }, []);
  return [elementRef, size];
}
