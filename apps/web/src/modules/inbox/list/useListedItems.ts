import { useMemo } from "react";

import { timeOnDay } from "@airdust/shared/inbox/inboxTime";

import type { deriveSnapshotSlices } from "../../../workspace/workspaceSlices.ts";
import type { InboxItem } from "../../../workspace/workspaceTypes.ts";
import { arrangeChats, landSettled } from "../../chat/list/chatList.ts";

/** Where an item that leaves goes: among the settled chats below, to the archived ones, or away. */
export type LeavesTo = "settled" | "archived" | "elsewhere";

/** The archived chats, with the ones that are on their way there. */
export function useArchivedChats(
  { archivedChats, inboxItems, visibleSettledChats }: ReturnType<typeof deriveSnapshotSlices>,
  leavingIds: ReadonlyMap<string, LeavesTo>,
): ReadonlyArray<InboxItem> {
  return useMemo(() => {
    const isLeaving = ({ id }: InboxItem) => leavingIds.get(id) === "archived";
    const leaving = [...inboxItems, ...visibleSettledChats]
      .filter((item) => item.kind === "channel" && isLeaving(item))
      .map((item) => ({ ...item, triageState: "archived", unread: false }) as const);
    if (leaving.length === 0) return archivedChats;
    return [...leaving, ...archivedChats.filter((item) => !isLeaving(item))];
  }, [archivedChats, inboxItems, visibleSettledChats, leavingIds]);
}

/** What the open list has: the chats with what is new, or a mail folder. */
export function useListedItems(
  slices: ReturnType<typeof deriveSnapshotSlices>,
  leavingIds: ReadonlyMap<string, LeavesTo>,
  folderItems: ReadonlyArray<InboxItem> | undefined,
): ReadonlyArray<InboxItem> {
  const { visibleInboxItems, visibleSettledChats, daemonMode, nowMs } = slices;
  const useUtc = daemonMode === "local-fixtures";
  const endOfTodayMs = timeOnDay(nowMs, { dayOffset: 1 }, useUtc) - 1;
  const chats = useMemo(() => {
    const clock = { nowMs: endOfTodayMs, useUtc };
    const isSettling = (id: string) => leavingIds.get(id) === "settled";
    const { open, settled } = landSettled(visibleInboxItems, visibleSettledChats, {
      isSettling,
      clock,
    });
    return arrangeChats(open, settled, clock);
  }, [visibleInboxItems, visibleSettledChats, leavingIds, endOfTodayMs, useUtc]);
  return folderItems ?? chats;
}
