import type { ChatPersonView } from "@airdust/contracts";

import type { ChatPersonContextValue } from "./chatPersonContext.ts";

/** How to get to the chat with someone. Absent when it is the one that is open. */
export function findWayToChat(
  { id, dmId, isSelf, canStartChat }: ChatPersonView,
  { channelId, accountId, onOpenChat, onStartChat }: ChatPersonContextValue,
): (() => void) | undefined {
  if (isSelf || dmId === channelId) return undefined;
  if (dmId !== undefined) return () => onOpenChat(dmId);
  if (canStartChat !== true || accountId === undefined || onStartChat === undefined)
    return undefined;
  return () => onStartChat({ accountId, personId: id });
}
