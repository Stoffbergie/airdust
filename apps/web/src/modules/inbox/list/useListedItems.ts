import { useMemo } from "react";

import { timeOnDay } from "@airdust/shared/inbox/inboxTime";

import type { deriveSnapshotSlices } from "../../../workspace/workspaceSlices.ts";
import type { InboxItem } from "../../../workspace/workspaceTypes.ts";
import { arrangeChats, landSettled } from "../../chat/list/chatList.ts";

/** Where an item that leaves goes: among the settled chats below, or out of the list. */
export type LeavesTo = "settled" | "elsewhere";

/** What the open list has: the chats with what is new, or a mail folder. */
export function useListedItems(
  slices: ReturnType<typeof deriveSnapshotSlices>,
  leavingIds: ReadonlyMap<string, LeavesTo>,
  folderItems: ReadonlyArray<InboxItem> | undefined,
): ReadonlyArray<InboxItem> {
  const { visibleInboxItems, visibleSettledChats, daemonMode, nowMs } = slices;
  const { channels, directMessages } = slices;
  const useUtc = daemonMode === "local-fixtures";
  const endOfTodayMs = timeOnDay(nowMs, { dayOffset: 1 }, useUtc) - 1;
  const chats = useMemo(() => {
    const clock = { nowMs: endOfTodayMs, useUtc };
    const isSettling = (id: string) => leavingIds.get(id) === "settled";
    const { open, settled } = landSettled(visibleInboxItems, visibleSettledChats, {
      isSettling,
      chats: [...channels, ...directMessages],
      clock,
    });
    return arrangeChats(open, settled, clock);
  }, [
    visibleInboxItems,
    visibleSettledChats,
    channels,
    directMessages,
    leavingIds,
    endOfTodayMs,
    useUtc,
  ]);
  return folderItems ?? chats;
}
