import { type RefObject, useEffect, useState } from "react";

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
      setIsCovered(!conversation.checkVisibility({ visibilityProperty: true }));
    });
    observer.observe(conversation);
    return () => {
      observer.disconnect();
      setIsCovered(false);
    };
  }, [conversationRef, hasSidePane]);
  return isCovered;
}
