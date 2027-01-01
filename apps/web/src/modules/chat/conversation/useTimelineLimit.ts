import { useState } from "react";

import type { FocusedChatMessage } from "../../../workspace/workspaceTypes.ts";

const FIRST_TIMELINE_LENGTH = 60;
const OLDER_MESSAGES_STEP = 50;

/**
 * How many messages to show during one visit to a conversation. Every visit starts over, and
 * opening another message during a visit never shows fewer, so the reader keeps their place.
 */
export function useTimelineLimit(
  { id, openedMessage }: { readonly id: string; readonly openedMessage: FocusedChatMessage | null },
  shownCount: number,
) {
  const [reach, setReach] = useState({ id, openedMessage, limit: FIRST_TIMELINE_LENGTH });
  const isSameVisit = reach.id === id;
  if (!isSameVisit || reach.openedMessage !== openedMessage) {
    const limit = isSameVisit ? Math.max(reach.limit, shownCount) : FIRST_TIMELINE_LENGTH;
    setReach({ id, openedMessage, limit });
  }
  const showOlder = () => {
    const limit = Math.max(reach.limit, shownCount + OLDER_MESSAGES_STEP);
    setReach((latest) => (latest === reach ? { ...reach, limit } : latest));
  };
  return { limit: reach.limit, showOlder };
}
