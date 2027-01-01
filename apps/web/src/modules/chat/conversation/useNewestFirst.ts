import { type RefObject, startTransition, useEffect, useLayoutEffect, useState } from "react";

import type { ChatEntry, FocusedChatMessage } from "../../../workspace/workspaceTypes.ts";

const DRAWN_AT_ONCE = 20;

/** Starts where a person starts writing, so their name is there, and not after an opened message. */
function findFirstDrawn(
  messages: ReadonlyArray<ChatEntry>,
  openedMessage: FocusedChatMessage | null,
): number {
  if (openedMessage !== null && openedMessage.opensAtEnd !== true) return 0;
  const openedIndex = messages.findIndex(({ id }) => id === openedMessage?.messageId);
  const newestIndex = messages.length - DRAWN_AT_ONCE;
  const latestIndex = openedIndex === -1 ? newestIndex : Math.min(newestIndex, openedIndex);
  return Math.max(
    0,
    messages.findLastIndex((message, index) => index <= latestIndex && !message.compact),
  );
}

/**
 * Draws the newest messages of a conversation at once, so that it opens without a wait, and the
 * earlier ones above them right after. All are drawn at once when it opens at one of them, or when
 * the newest do not fill the screen.
 */
export function useNewestFirst(
  messages: ReadonlyArray<ChatEntry>,
  openedMessage: FocusedChatMessage | null,
) {
  const [isWhole, setIsWhole] = useState(false);
  const hasMessages = messages.length > 0;
  const drawnFrom = isWhole ? 0 : findFirstDrawn(messages, openedMessage);
  if (hasMessages && !isWhole && drawnFrom === 0) setIsWhole(true);
  useEffect(() => {
    if (hasMessages) startTransition(() => setIsWhole(true));
  }, [hasMessages]);
  return {
    drawnFrom,
    drawAll: () => setIsWhole(true),
  };
}

/** Calls back before anything is shown when the messages leave room at the end. */
export function useUnfilled(
  viewportRef: RefObject<HTMLElement | null>,
  onUnfilled: (() => void) | undefined,
): void {
  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (viewport !== null && viewport.scrollHeight <= viewport.clientHeight) onUnfilled?.();
  }, [viewportRef, onUnfilled]);
}
