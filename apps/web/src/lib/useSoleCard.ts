import { useState } from "react";

let replaceOpenCard = () => {};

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
      if (next && document.querySelector('[role="menu"]') !== null) return;
      if (next) {
        replaceOpenCard();
        replaceOpenCard = () => setStage("replaced");
      }
      setStage(next ? "open" : "closed");
    },
  };
}
