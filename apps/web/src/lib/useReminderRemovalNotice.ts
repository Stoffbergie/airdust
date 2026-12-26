import { toast } from "@ui-sdk/react/toast";
import { useEffect } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { FailedReminderRemoval } from "@airdust/contracts";

/** Says once why a deleted reminder came back, also when that happened while away. */
export function useReminderRemovalNotice(revision: number): void {
  useEffect(() => {
    if (revision === 0) return;
    void callDaemonRpc<ReadonlyArray<FailedReminderRemoval>>("reminders.takeFailedRemovals")
      .then((removals) => {
        for (const { title, reason } of removals) {
          toast(`“${title}” was not deleted. ${reason}`);
        }
      })
      .catch(() => undefined);
  }, [revision]);
}
