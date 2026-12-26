import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { RelatedItemView } from "@airdust/contracts";

/** Looks up what is worth reading before a meeting, once each time the meeting is opened. */
export function useRelatedItems(inviteId: string): ReadonlyArray<RelatedItemView> {
  const [items, setItems] = useState<ReadonlyArray<RelatedItemView>>([]);
  useEffect(() => {
    let isActive = true;
    void callDaemonRpc<ReadonlyArray<RelatedItemView>>("calendar.findRelated", { inviteId })
      .then((found) => {
        if (isActive) setItems(found);
      })
      .catch(() => {
        void 0;
      });
    return () => {
      isActive = false;
    };
  }, [inviteId]);
  return items;
}
