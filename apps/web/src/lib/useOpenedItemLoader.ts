import { useEffect, useRef, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { InboxItemView } from "@airdust/contracts";

/** Item opened by id from outside the visible list. `item` is null once it no longer exists. */
export interface OpenedItem {
  readonly id: string;
  readonly revision: number;
  readonly item: InboxItemView | null;
}

/** Loads the item behind a search result or link and marks it read, as a click in the list does. */
export function useOpenedItemLoader(id: string | null, revision: number): OpenedItem | null {
  const [opened, setOpened] = useState<OpenedItem | null>(null);
  const markedReadId = useRef<string | null>(null);

  useEffect(() => {
    if (id === null) {
      markedReadId.current = null;
      return;
    }
    let active = true;
    void callDaemonRpc<InboxItemView | null>("inbox.getItem", { id })
      .then((item) => {
        if (!active) return undefined;
        setOpened({ id, revision, item });
        if (item?.unread !== true || markedReadId.current === id) return undefined;
        markedReadId.current = id;
        return callDaemonRpc("inbox.markRead", { id: item.id });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [id, revision]);

  return opened?.id === id ? opened : null;
}
