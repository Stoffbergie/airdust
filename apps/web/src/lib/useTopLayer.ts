import { useLayoutEffect } from "react";

/**
 * Lifts an open `popover="manual"` surface into the browser's top layer, above every pane and out
 * of reach of any clip.
 */
export function useTopLayer(surfaceRef: React.RefObject<HTMLElement | null>, open: boolean): void {
  useLayoutEffect(() => {
    if (!open) return;
    surfaceRef.current?.showPopover();
  }, [surfaceRef, open]);
}
