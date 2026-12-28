import { type RefObject, useEffect, useState } from "react";

/** Below this width a pane lies over its conversation, as the look of `ChatSidePane` says too. */
const ROOM_FOR_BOTH_PX = 700;

/** From this window width on the other columns make room for a pane, as `index.css` says too. */
const ROOMY_WINDOW_PX = 1108;
const ROOMY_WINDOW_FOLDED_PX = 1016;

/** Whether a pane fits beside a conversation. */
export function hasRoomBeside(place: HTMLElement | null): boolean {
  if (place === null) return false;
  const isFolded = place.closest('.airdust-window[data-sidebar-collapsed="true"]') !== null;
  const roomyWindowPx = isFolded ? ROOMY_WINDOW_FOLDED_PX : ROOMY_WINDOW_PX;
  return place.clientWidth >= ROOM_FOR_BOTH_PX || window.innerWidth >= roomyWindowPx;
}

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
