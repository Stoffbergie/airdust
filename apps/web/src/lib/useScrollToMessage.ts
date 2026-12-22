import { useEffect, useRef } from "react";

import type { FocusedChatMessage } from "./workspaceTypes.ts";

/** Returns a ref for the focused message and brings it into view once it is loaded. */
export function useScrollToMessage(
  focused: FocusedChatMessage | null,
  messages: ReadonlyArray<{ readonly id: string }>,
): React.RefObject<HTMLDivElement | null> {
  const focusedRef = useRef<HTMLDivElement>(null);
  const isLoaded = messages.some((message) => message.id === focused?.messageId);
  useEffect(() => {
    if (focused !== null && isLoaded) focusedRef.current?.scrollIntoView({ block: "center" });
  }, [focused, isLoaded]);
  return focusedRef;
}
