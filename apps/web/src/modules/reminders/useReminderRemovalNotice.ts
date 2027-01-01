import { useEffect } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { FailedReminderRemoval } from "@airdust/contracts";

import { tell } from "../../window/headerNotices.ts";

/** Says once why a deleted reminder came back, also when that happened while away. */
export function useReminderRemovalNotice(revision: number): void {
  useEffect(() => {
    if (revision === 0) return;
    void callDaemonRpc<ReadonlyArray<FailedReminderRemoval>>("reminders.takeFailedRemovals")
      .then((removals) => {
        for (const { title, reason } of removals) {
          tell(`“${title}” was not deleted. ${reason}`, { outlivesWindow: true });
        }
      })
      .catch(() => undefined);
  }, [revision]);
}
