import { type RefObject, useEffect } from "react";

/**
 * Gives the keyboard to the text box when whatever had it inside `areaRef` disappears. It would
 * fall to the page otherwise, where the next letters archive and settle mail.
 */
export function useKeptFocus(
  areaRef: RefObject<HTMLElement | null>,
  boxRef: RefObject<HTMLElement | null>,
): void {
  useEffect(() => {
    const area = areaRef.current;
    if (area === null) return undefined;
    let focused: Element | undefined;
    const onFocusIn = ({ target }: FocusEvent) => {
      focused = target instanceof Element ? target : undefined;
    };
    const onFocusOut = () => {
      const left = focused;
      queueMicrotask(() => {
        if (left?.isConnected === true && focused === left) focused = undefined;
      });
    };
    const observer = new MutationObserver(() => {
      if (focused === undefined || focused.isConnected) return;
      focused = undefined;
      if (document.activeElement === document.body) boxRef.current?.focus();
    });
    area.addEventListener("focusin", onFocusIn);
    area.addEventListener("focusout", onFocusOut);
    observer.observe(area, { childList: true, subtree: true });
    return () => {
      area.removeEventListener("focusin", onFocusIn);
      area.removeEventListener("focusout", onFocusOut);
      observer.disconnect();
    };
  }, [areaRef, boxRef]);
}
