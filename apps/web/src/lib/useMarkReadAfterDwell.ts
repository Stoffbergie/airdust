// @effect-diagnostics globalTimers:off
import { useEffect } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { InboxItemView } from "@airdust/contracts";

const DWELL_MS = 2_000;

/** Marks the open item read once it has been on screen in a focused window for a moment. */
export function useMarkReadAfterDwell(item: InboxItemView | null): void {
  const unreadId = item?.unread === true && !item.id.startsWith("folder-row-") ? item.id : null;
  useEffect(() => {
    if (unreadId === null) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const pause = () => clearTimeout(timer);
    const start = () => {
      pause();
      timer = setTimeout(() => {
        void callDaemonRpc("inbox.markRead", { id: unreadId }).catch(() => undefined);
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
  }, [unreadId]);
}
