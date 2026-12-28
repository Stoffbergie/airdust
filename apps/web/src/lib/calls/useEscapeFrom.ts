import { type RefObject, useEffect } from "react";

/**
 * Listens for Escape while the focus is inside an element. It also counts when the focus is
 * nowhere, which is where it goes when the button that had it disappears.
 */
export function useEscapeFrom(
  elementRef: RefObject<HTMLElement | null>,
  onEscape: () => void,
): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (document.querySelector('[role="menu"]') !== null) return;
      const { activeElement, body } = document;
      if (activeElement !== body && !elementRef.current?.contains(activeElement)) return;
      event.preventDefault();
      event.stopPropagation();
      onEscape();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [elementRef, onEscape]);
}
