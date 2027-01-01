// @effect-diagnostics cryptoRandomUUID:off
import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { RelatedItemView } from "@airdust/contracts";

const CLIENT_KEY = crypto.randomUUID();

interface LoadedRelated {
  readonly inviteId: string;
  readonly revision: number;
  readonly items: ReadonlyArray<RelatedItemView>;
}

/** Looks up what is worth reading before a meeting, keeping it current with `revision`. */
export function useRelatedItems(
  inviteId: string,
  revision: number,
): ReadonlyArray<RelatedItemView> {
  const [loaded, setLoaded] = useState<LoadedRelated>();
  useEffect(() => {
    let isActive = true;
    void callDaemonRpc<ReadonlyArray<RelatedItemView>>("calendar.findRelated", {
      inviteId,
      clientKey: CLIENT_KEY,
    })
      .then((items) => {
        if (isActive) setLoaded({ inviteId, revision, items });
      })
      .catch(() => {
        void 0;
      });
    return () => {
      isActive = false;
    };
  }, [inviteId, revision]);
  return loaded?.inviteId === inviteId ? loaded.items : [];
}
