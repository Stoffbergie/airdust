import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { SnoozeContextView } from "@airdust/contracts";

/** Loads the snooze times fresh each time the snooze menu opens. */
export function useSnoozeContext(isOpen: boolean): SnoozeContextView | null {
  const [context, setContext] = useState<SnoozeContextView | null>(null);
  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    void callDaemonRpc<SnoozeContextView>("inbox.snoozeContext")
      .then((next) => {
        if (active) setContext(next);
      })
      .catch(() => {
        void 0;
      });
    return () => {
      active = false;
      setContext(null);
    };
  }, [isOpen]);
  return context;
}
