import { createHoverCardController } from "@ui-sdk/react/hover-card";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { HoverPeekView } from "@airdust/contracts";

import { prefetchMailDetail } from "./useWorkspaceLoaders.ts";
import type { InboxItem } from "./workspaceTypes.ts";

const PRELOAD_DELAY_MS = 60;
const MAX_WAIT_MS = 400;
const MAX_KEPT_PEEKS = 60;

interface KeptPeek {
  readonly key: string;
  /** `null` when the last load failed or found nothing. */
  readonly peek: HoverPeekView | null;
}

type Peeks = ReadonlyMap<string, KeptPeek>;
type PeekEntry = readonly [string, KeptPeek];

function toPeekKey(item: InboxItem): string {
  return [item.rev, item.arrivedAt, item.unread, item.avatarUrl].join(":");
}

async function fetchPeek(id: string, key: string): Promise<PeekEntry> {
  const peek = await callDaemonRpc<HoverPeekView | null>("inbox.hoverPeek", { id }).catch(
    () => null,
  );
  return [id, { key, peek }];
}

function addPeeks(kept: Peeks, entries: ReadonlyArray<PeekEntry>): Peeks {
  return new Map([...new Map([...kept, ...entries])].slice(-MAX_KEPT_PEEKS));
}

/**
 * Peeks by row. The rows around the pointer load ahead, so a card opens with all it has to show.
 * Finds nothing while a peek is loading, and `null` when it failed or takes too long. A late one
 * waits for the next time the card opens, so the open card keeps its height.
 */
function usePeeks(items: ReadonlyArray<InboxItem>, opened: InboxItem | null) {
  const [peeks, setPeeks] = useState<Peeks>(new Map());
  const preloadTimer = useRef(0);
  const openedId = opened?.id;
  const openedKey = opened === null ? "" : toPeekKey(opened);
  const [overdueId, setOverdueId] = useState<string>();
  const isWaiting = openedId !== undefined && !peeks.has(openedId);

  useEffect(() => {
    if (openedId === undefined) return;
    let active = true;
    prefetchMailDetail(openedId);
    void fetchPeek(openedId, openedKey).then((entry) => {
      if (active) setPeeks((prev) => addPeeks(prev, [entry]));
    });
    return () => {
      active = false;
    };
  }, [openedId, openedKey]);

  useEffect(() => {
    if (!isWaiting) return;
    const timer = window.setTimeout(() => setOverdueId(openedId), MAX_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [isWaiting, openedId]);

  useEffect(() => () => window.clearTimeout(preloadTimer.current), []);

  const preloadAround = (id: string) => {
    window.clearTimeout(preloadTimer.current);
    preloadTimer.current = window.setTimeout(() => {
      const index = items.findIndex((item) => item.id === id);
      const nearby = items.slice(Math.max(0, index - 1), index + 2);
      const missing = nearby.filter((item) => {
        const kept = peeks.get(item.id);
        return !kept?.peek || kept.key !== toPeekKey(item);
      });
      void Promise.all(missing.map((item) => fetchPeek(item.id, toPeekKey(item)))).then((loaded) =>
        setPeeks((prev) => addPeeks(prev, loaded)),
      );
    }, PRELOAD_DELAY_MS);
  };

  const startPeek = (item: InboxItem) => {
    setOverdueId(undefined);
    if (item.kind !== "calendar") return;
    setPeeks((prev) => new Map([...prev].filter(([keptId]) => keptId !== item.id)));
  };

  const findPeek = (id: string) => (id === overdueId ? null : peeks.get(id)?.peek);

  return { findPeek, startPeek, preloadAround };
}

/** The row the card is for. React draws a store before the next frame, which is when the card moves. */
function createHoveredRow() {
  let row: InboxItem | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => row,
    set: (next: InboxItem) => {
      row = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** The hover card beside the list. It loads each time it opens and stays away from the open item. */
export function useHoverPeek(items: ReadonlyArray<InboxItem>, selectedId: string | null) {
  const [controller] = useState(() => createHoverCardController<InboxItem>());
  const [hoveredRow] = useState(createHoveredRow);
  const hovered = useSyncExternalStore(hoveredRow.subscribe, hoveredRow.get);
  const item = items.find((entry) => entry.id === hovered?.id) ?? hovered;
  const [isOpen, setIsOpen] = useState(false);
  const { findPeek, startPeek, preloadAround } = usePeeks(items, isOpen ? item : null);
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
    if (next !== undefined) {
      startPeek(next);
      hoveredRow.set(next);
    }
    setIsOpen(open);
  };

  const onPayloadChange = (payload: unknown) => {
    if (payload === undefined) return;
    const next = payload as InboxItem;
    if (next.id === selectedId) {
      controller.close();
      return;
    }
    if (next.id !== hovered?.id) startPeek(next);
    hoveredRow.set(next);
  };

  const peek = item === null ? undefined : findPeek(item.id);
  return { controller, item, peek, preloadAround, onOpenChange, onPayloadChange };
}
