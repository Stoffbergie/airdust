import { type RefObject, useEffect, useRef } from "react";

/** Tells an answer that comes later whether what asked for it is still on the screen. */
export function useIsShownRef(): RefObject<boolean> {
  const isShownRef = useRef(false);
  useEffect(() => {
    isShownRef.current = true;
    return () => {
      isShownRef.current = false;
    };
  }, []);
  return isShownRef;
}
