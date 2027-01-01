import { useEffect } from "react";

import type { WorkspaceSnapshot } from "@airdust/contracts";

import { setDesktopUnreadCount } from "./desktopHost.ts";

/** Keeps the number on the Dock icon the same as the unread items in the inbox. */
export function useDockBadge(snapshot: WorkspaceSnapshot | null): void {
  const unreadCount = snapshot?.unreadInboxCount;
  useEffect(() => {
    if (unreadCount !== undefined) void setDesktopUnreadCount(unreadCount);
  }, [unreadCount]);
}
