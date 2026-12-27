import { type RefObject, useEffect, useState } from "react";

/** Whether a pane lies over a conversation now. */
export function isConversationCovered(conversation: HTMLElement | null): boolean {
  return conversation?.checkVisibility({ visibilityProperty: true }) === false;
}

/** Whether the pane beside a conversation lies over it, as it does in a narrow window. */
export function useIsCovered(
  conversationRef: RefObject<HTMLElement | null>,
  hasSidePane: boolean,
): boolean {
  const [isCovered, setIsCovered] = useState(false);
  useEffect(() => {
    const conversation = conversationRef.current;
    if (!hasSidePane || conversation === null) return;
    const observer = new ResizeObserver(() => {
      setIsCovered(isConversationCovered(conversation));
    });
    observer.observe(conversation);
    return () => {
      observer.disconnect();
      setIsCovered(false);
    };
  }, [conversationRef, hasSidePane]);
  return isCovered;
}
