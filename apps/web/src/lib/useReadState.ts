// @effect-diagnostics globalTimers:off
import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { InboxItemView } from "@airdust/contracts";

import { isFolderRow, readMessageArrival } from "./inboxItems.ts";
import { changeMark, readMarkedItem } from "./inboxMarks.ts";
import { toastRpcError } from "./workspaceActionHelpers.ts";

const DWELL_MS = 2_000;

/**
 * Marks an item read because it was opened, after what is still on its way for it. It also carries
 * an unread mark that is asked for meanwhile, which is not refused without a word.
 */
export function markOpenedRead(item: InboxItemView): void {
  if (!readMarkedItem(item).unread) return;
  const store = (isUnread: boolean) =>
    callDaemonRpc(isUnread ? "inbox.markUnread" : "inbox.markRead", { id: item.id }).then(
      () => true,
      (err: unknown) => {
        if (isUnread) toastRpcError(err, "That could not be changed");
        return false;
      },
    );
  void changeMark(item, { name: "unread", isOn: false }, store);
}

/**
 * Marks the open item read once it has been on screen in a focused window for a moment, unless it
 * was just marked unread on purpose.
 */
export function useReadState(
  item: InboxItemView | null,
  options: {
    readonly isPaused: boolean;
    readonly findItem: (id: string) => InboxItemView | null | undefined;
  },
) {
  const { isPaused, findItem } = options;
  const [kept, setKept] = useState<{
    readonly id: string;
    readonly messageArrivedAt: number;
  } | null>(null);
  const isKeptUnread =
    kept !== null && item?.id === kept.id && readMessageArrival(item) <= kept.messageArrivedAt;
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

  const storeUnread = async (id: string, unread: boolean): Promise<boolean> => {
    try {
      await callDaemonRpc(unread ? "inbox.markUnread" : "inbox.markRead", { id });
      return true;
    } catch (err) {
      toastRpcError(err, "That could not be changed");
      return false;
    }
  };
  const setUnread = (id: string, unread: boolean): Promise<boolean> => {
    if (id === item?.id)
      setKept(unread ? { id, messageArrivedAt: readMessageArrival(item) } : null);
    const store = (isOn: boolean) => storeUnread(id, isOn);
    const marked = findItem(id);
    if (marked === null || marked === undefined) return store(unread);
    return changeMark(marked, { name: "unread", isOn: unread }, store);
  };
  return { setUnread };
}
