import { type RefObject, useLayoutEffect, useRef } from "react";

function focusFirst(candidates: ReadonlyArray<Element | null>): void {
  const target = candidates.find(
    (candidate) =>
      candidate instanceof HTMLElement &&
      candidate !== document.body &&
      candidate.checkVisibility({ visibilityProperty: true }),
  );
  if (target instanceof HTMLElement) target.focus();
}

/**
 * Keeps the keyboard in reach while a pane opens and closes. Closing it from within goes back to
 * what opened it, or to the message box once that is gone. A pane that covers what opened it takes
 * the focus itself.
 */
export function useReturnedFocus(
  paneRef: RefObject<HTMLElement | null>,
  closeButtonRef: RefObject<HTMLElement | null>,
  messageBoxRef: RefObject<HTMLElement | null>,
): void {
  const openerRef = useRef<Element | null>(null);
  useLayoutEffect(() => {
    const pane = paneRef.current;
    openerRef.current ??= document.activeElement;
    const isOpenerCovered =
      openerRef.current?.checkVisibility({ visibilityProperty: true }) === false;
    if (isOpenerCovered) closeButtonRef.current?.focus();
    return () => {
      if (pane?.contains(document.activeElement) !== true) return;
      requestAnimationFrame(() => {
        if (!pane.isConnected) focusFirst([openerRef.current, messageBoxRef.current]);
      });
    };
  }, [paneRef, closeButtonRef, messageBoxRef]);
}
