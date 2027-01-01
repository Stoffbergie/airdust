import { type RefObject, useLayoutEffect, useRef, useState } from "react";

/** Tells whether a folded text has more lines than it shows, also after its width changed. */
export function useIsCutOff<Element extends HTMLElement>(
  isOpen: boolean,
): { readonly textRef: RefObject<Element | null>; readonly isCutOff: boolean } {
  const textRef = useRef<Element>(null);
  const [isCutOff, setIsCutOff] = useState(false);
  useLayoutEffect(() => {
    const text = textRef.current;
    if (text === null || isOpen) return;
    const measure = () => setIsCutOff(text.scrollHeight > text.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(text);
    return () => observer.disconnect();
  }, [isOpen]);
  return { textRef, isCutOff };
}
