import { type RefObject, useLayoutEffect, useRef } from "react";

import { focusUnlessTyping } from "../../writing/editor/textBoxFocus.ts";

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
 * what opened it, or to the message box once that is gone. A pane takes the focus itself when it
 * covers what opened it, or when it was picked.
 */
export function useReturnedFocus(
  paneRef: RefObject<HTMLElement | null>,
  closeButtonRef: RefObject<HTMLElement | null>,
  messageBoxRef: RefObject<HTMLElement | null>,
  focusCount: number,
): void {
  const openerRef = useRef<Element | null>(null);
  useLayoutEffect(() => {
    const pane = paneRef.current;
    openerRef.current ??= document.activeElement;
    const isOpenerCovered =
      openerRef.current?.checkVisibility({ visibilityProperty: true }) === false;
    const isFocusInside = pane?.contains(document.activeElement) === true;
    if (isOpenerCovered && !isFocusInside) closeButtonRef.current?.focus();
    else if (focusCount > 0) focusUnlessTyping(closeButtonRef.current);
    return () => {
      if (pane?.contains(document.activeElement) !== true) return;
      requestAnimationFrame(() => {
        const isFocusLost = document.activeElement === document.body;
        if (!pane.isConnected && isFocusLost)
          focusFirst([openerRef.current, messageBoxRef.current]);
      });
    };
  }, [paneRef, closeButtonRef, messageBoxRef, focusCount]);
}
