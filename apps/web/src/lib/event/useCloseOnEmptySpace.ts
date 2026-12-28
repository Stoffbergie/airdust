import { useEffect, useEffectEvent } from "react";

const OPEN_MENU = '[aria-haspopup][aria-expanded="true"]';

function isEmptyCalendarSpace(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return target.closest("[data-calendar-space]") !== null && target.closest("button") === null;
}

/**
 * Closes on a click in the calendar beside the events. Letting go of a dragged event is none, and
 * neither is a click that closes a menu.
 */
export function useCloseOnEmptySpace(isActive: boolean, onClose: () => void): void {
  const close = useEffectEvent(onClose);
  useEffect(() => {
    if (!isActive) return;
    let hasStarted = false;
    const onPointerDown = (event: PointerEvent) => {
      hasStarted =
        event.button === 0 &&
        isEmptyCalendarSpace(event.target) &&
        document.querySelector(OPEN_MENU) === null;
    };
    const onPointerUp = (event: PointerEvent) => {
      hasStarted &&= isEmptyCalendarSpace(event.target);
    };
    const onClick = (event: MouseEvent) => {
      if (hasStarted && isEmptyCalendarSpace(event.target)) close();
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("pointerup", onPointerUp, true);
    window.addEventListener("click", onClick);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("pointerup", onPointerUp, true);
      window.removeEventListener("click", onClick);
    };
  }, [isActive]);
}
