import { createHoverCardController } from "@ui-sdk/react/hover-card";
import { useEffect, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { HoverPeekView } from "@airdust/contracts";

import { prefetchMailDetail } from "./useWorkspaceLoaders.ts";
import type { InboxItem } from "./workspaceTypes.ts";

function usePeekContent(item: InboxItem | null, isOpen: boolean) {
  const [loaded, setLoaded] = useState<{ readonly peek: HoverPeekView; readonly key: string }>();
  const id = item?.id;
  const key =
    item === null ? "" : [item.id, item.rev, item.arrivedAt, item.unread, item.avatarUrl].join(":");
  useEffect(() => {
    if (id === undefined || !isOpen) return;
    let active = true;
    prefetchMailDetail(id);
    void callDaemonRpc<HoverPeekView | null>("inbox.hoverPeek", { id })
      .then((peek) => {
        if (active && peek !== null) setLoaded({ peek, key });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [id, key, isOpen]);
  return {
    peek: loaded !== undefined && loaded.peek.inboxId === id ? loaded.peek : undefined,
    forgetPeek: () => setLoaded(undefined),
  };
}

/** The hover card beside the list. It loads each time it opens and stays away from the open item. */
export function useHoverPeek(items: ReadonlyArray<InboxItem>, selectedId: string | null) {
  const [controller] = useState(() => createHoverCardController<InboxItem>());
  const [hovered, setHovered] = useState<InboxItem | null>(null);
  const item = items.find((entry) => entry.id === hovered?.id) ?? hovered;
  const [isOpen, setIsOpen] = useState(false);
  const { peek, forgetPeek } = usePeekContent(item, isOpen);
  const isOverOpenItem = isOpen && item?.id === selectedId;
  useEffect(() => {
    if (isOverOpenItem) controller.close();
  }, [controller, isOverOpenItem]);

  const onOpenChange = (open: boolean, details: { readonly cancel: () => void }) => {
    const next = open ? controller.getPayload() : undefined;
    if (next !== undefined && next.id === selectedId) {
      details.cancel();
      return;
    }
    if (next !== undefined) setHovered(next);
    if (next?.kind === "calendar") forgetPeek();
    setIsOpen(open);
  };

  const onPayloadChange = (payload: unknown) => {
    if (payload === undefined) return;
    const next = payload as InboxItem;
    if (next.id === selectedId) {
      controller.close();
      return;
    }
    setHovered(next);
  };

  return { controller, item, peek, onOpenChange, onPayloadChange };
}
