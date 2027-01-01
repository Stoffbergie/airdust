import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { ReminderOriginView } from "@airdust/contracts";

/**
 * The message or note a reminder was made from, or nothing when that is not known. Looked up again
 * with every `revision` of the workspace, because the message can go away.
 */
export function useReminderOrigin(
  reminderId: string,
  revision: number,
): ReminderOriginView | undefined {
  const [loaded, setLoaded] = useState<{
    readonly reminderId: string;
    readonly origin: ReminderOriginView | null;
  }>();
  useEffect(() => {
    if (revision === 0) return undefined;
    let isCurrent = true;
    void callDaemonRpc<ReminderOriginView | null>("reminders.getOrigin", { id: reminderId })
      .then((origin) => {
        if (isCurrent) setLoaded({ reminderId, origin });
      })
      .catch(() => undefined);
    return () => {
      isCurrent = false;
    };
  }, [reminderId, revision]);
  return loaded?.reminderId === reminderId ? (loaded.origin ?? undefined) : undefined;
}
