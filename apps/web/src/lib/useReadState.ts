// @effect-diagnostics globalTimers:off
import { toast } from "@ui-sdk/react/toast";
import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { InboxItemView } from "@airdust/contracts";

import { isFolderRow } from "./inboxItems.ts";
import { toastRpcError } from "./workspaceActionHelpers.ts";

const DWELL_MS = 2_000;

interface MarkResult {
  readonly ok: true;
  readonly changed?: boolean;
  readonly arrivedAt?: number;
}

function useDwellMarkRead(waitingId: string | null): void {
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
}

/**
 * Marks the open item read once it has been on screen in a focused window for a moment, unless it
 * was just marked unread on purpose.
 */
export function useReadState(item: InboxItemView | null) {
  const [kept, setKept] = useState<Pick<InboxItemView, "id" | "arrivedAt"> | null>(null);
  const isKeptUnread = kept !== null && item?.id === kept.id && item.arrivedAt === kept.arrivedAt;
  if (kept !== null && !isKeptUnread) setKept(null);
  const isWaiting = item !== null && item.unread && !isFolderRow(item) && !isKeptUnread;
  useDwellMarkRead(isWaiting ? item.id : null);

  const requestUnread = async (
    id: string,
    unread: boolean,
    expectedArrivedAt?: number,
  ): Promise<MarkResult | undefined> => {
    if (unread) {
      if (id === item?.id) setKept({ id, arrivedAt: item.arrivedAt });
    } else {
      setKept((current) => (current?.id === id ? null : current));
    }
    try {
      const params = expectedArrivedAt === undefined ? { id } : { id, expectedArrivedAt };
      return await callDaemonRpc<MarkResult>(
        unread ? "inbox.markUnread" : "inbox.markRead",
        params,
      );
    } catch (err) {
      toastRpcError(err, "That could not be changed");
      return undefined;
    }
  };
  const setUnread = async (id: string, unread: boolean): Promise<boolean> =>
    (await requestUnread(id, unread)) !== undefined;
  const markUnread = async (id: string): Promise<void> => {
    const result = await requestUnread(id, true);
    if (result === undefined) return;
    if (result.changed === false) {
      toast("Marked as unread");
      return;
    }
    const { arrivedAt } = result;
    toast("Marked as unread", {
      action: { label: "Undo", onAction: () => void requestUnread(id, false, arrivedAt) },
    });
  };
  return { setUnread, markUnread };
}
