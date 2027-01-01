import { useState } from "react";

let replaceOpenCard = () => {};

const LET_GO_AFTER_PX = 12;

let areCardsHeld = false;

/**
 * Keeps cards closed until the pointer moves on from where it clicked, or something is pressed.
 * What moves under a pointer that rests there, such as a message beside a pane that opens, was not
 * pointed at.
 */
export function holdCardsUntilMoved(click: {
  readonly clientX: number;
  readonly clientY: number;
  /** Zero for a click made with the keyboard, which says nothing about where the pointer is. */
  readonly detail: number;
}): void {
  if (areCardsHeld) return;
  areCardsHeld = true;
  let from = click.detail === 0 ? undefined : { x: click.clientX, y: click.clientY };
  const listening = new AbortController();
  const letGo = () => {
    areCardsHeld = false;
    listening.abort();
  };
  const onMove = ({ clientX, clientY }: PointerEvent) => {
    from ??= { x: clientX, y: clientY };
    if (Math.hypot(clientX - from.x, clientY - from.y) >= LET_GO_AFTER_PX) letGo();
  };
  window.addEventListener("pointermove", onMove, { signal: listening.signal });
  for (const press of ["keydown", "pointerdown"]) {
    window.addEventListener(press, letGo, { signal: listening.signal, capture: true });
  }
}

/**
 * Whether a card that opens on hover is open. Opening one closes the other that was still open, and
 * none opens while a menu is there.
 */
export function useSoleCard() {
  const [stage, setStage] = useState<"closed" | "open" | "replaced">("closed");
  return {
    isOpen: stage === "open",
    isReplaced: stage === "replaced",
    setIsOpen: (next: boolean) => {
      if (next && areCardsHeld) return;
      if (next && document.querySelector('[role="menu"]') !== null) return;
      if (next) {
        replaceOpenCard();
        replaceOpenCard = () => setStage("replaced");
      }
      setStage(next ? "open" : "closed");
    },
  };
}
