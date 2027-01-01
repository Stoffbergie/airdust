import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { InboxItemView } from "@airdust/contracts";

/** Item opened by id from outside the visible list. `item` is null once it no longer exists. */
export interface OpenedItem {
  readonly id: string;
  readonly revision: number;
  readonly item: InboxItemView | null;
}

/** Loads the item behind a search result or link, again whenever the store changes. */
export function useOpenedItemLoader(id: string | null, revision: number): OpenedItem | null {
  const [opened, setOpened] = useState<OpenedItem | null>(null);

  useEffect(() => {
    if (id === null) return;
    let active = true;
    void callDaemonRpc<InboxItemView | null>("inbox.getItem", { id })
      .then((item) => {
        if (active) setOpened({ id, revision, item });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [id, revision]);

  return opened?.id === id ? opened : null;
}
