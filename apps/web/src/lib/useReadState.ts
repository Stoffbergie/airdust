// @effect-diagnostics globalTimers:off
import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { InboxItemView } from "@airdust/contracts";

import { isFolderRow } from "./inboxItems.ts";
import { toastRpcError } from "./workspaceActionHelpers.ts";

const DWELL_MS = 2_000;

/**
 * Marks the open item read once it has been on screen in a focused window for a moment, unless it
 * was just marked unread on purpose.
 */
export function useReadState(item: InboxItemView | null, isPaused = false) {
  const [kept, setKept] = useState<Pick<InboxItemView, "id" | "arrivedAt"> | null>(null);
  const isKeptUnread = kept !== null && item?.id === kept.id && item.arrivedAt === kept.arrivedAt;
  if (kept !== null && !isKeptUnread) setKept(null);
  const isWaiting =
    !isPaused && item !== null && item.unread && !isFolderRow(item) && !isKeptUnread;
  const waitingId = isWaiting ? item.id : null;
  useEffect(() => {
    if (waitingId === null) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const pause = () => clearTimeout(timer);
    const start = () => {
      pause();
      timer = setTimeout(() => {
        void callDaemonRpc("inbox.markRead", { id: waitingId }).catch(() => undefined);
      }, DWELL_MS);
    };
    if (document.hasFocus()) start();
    window.addEventListener("focus", start);
    window.addEventListener("blur", pause);
    return () => {
      pause();
      window.removeEventListener("focus", start);
      window.removeEventListener("blur", pause);
    };
  }, [waitingId]);

  const setUnread = async (id: string, unread: boolean): Promise<boolean> => {
    if (id === item?.id) setKept(unread ? { id, arrivedAt: item.arrivedAt } : null);
    try {
      await callDaemonRpc(unread ? "inbox.markUnread" : "inbox.markRead", { id });
      return true;
    } catch (err) {
      toastRpcError(err, "That could not be changed");
      return false;
    }
  };
  return { setUnread };
}
