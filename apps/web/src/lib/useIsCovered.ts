import { type RefObject, useEffect } from "react";

/** Whether a pane lies over a conversation now. */
export function isConversationCovered(conversation: HTMLElement | null): boolean {
  return conversation?.checkVisibility({ visibilityProperty: true }) === false;
}

/** Tells whether the pane beside a conversation lies over it, as it does in a narrow window. */
export function useCoverWatch(
  conversationRef: RefObject<HTMLElement | null>,
  hasSidePane: boolean,
  setIsCovered: (isCovered: boolean) => void,
): void {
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
  }, [conversationRef, hasSidePane, setIsCovered]);
}
