import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { RelatedItemView } from "@airdust/contracts";

/**
 * Looks up what is worth reading before a meeting, once each time the meeting is opened. With an
 * `account` it only looks there.
 */
export function useRelatedItems(
  inviteId: string,
  account: string | undefined,
): ReadonlyArray<RelatedItemView> {
  const [items, setItems] = useState<ReadonlyArray<RelatedItemView>>([]);
  useEffect(() => {
    let isActive = true;
    void callDaemonRpc<ReadonlyArray<RelatedItemView>>("calendar.findRelated", {
      inviteId,
      account,
    })
      .then((found) => {
        if (isActive) setItems(found);
      })
      .catch(() => {
        void 0;
      });
    return () => {
      isActive = false;
    };
  }, [inviteId, account]);
  return items;
}
