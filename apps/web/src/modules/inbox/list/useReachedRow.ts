import { useState } from "react";

/** Whether the pointer or the keyboard was on a row yet, for it to get its buttons only then. */
export function useReachedRow() {
  const [isReached, setIsReached] = useState(false);
  return { isReached, onReach: () => setIsReached(true) };
}
