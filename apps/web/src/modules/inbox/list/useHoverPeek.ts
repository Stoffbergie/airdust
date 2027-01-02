import { createHoverCardController } from "@ui-sdk/react/hover-card";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { HoverPeekView } from "@airdust/contracts";

import { prefetchMailDetail } from "../../../workspace/useWorkspaceLoaders.ts";
import type { InboxItem } from "../../../workspace/workspaceTypes.ts";
import { preloadFileStarts } from "../../files/fileStarts.ts";
import { isFolderRow } from "../inboxItems.ts";

const PRELOAD_DELAY_MS = 60;
const MAX_WAIT_MS = 400;
const MAX_KEPT_PEEKS = 60;
const MAX_INVITE_AGE_MS = 2000;

interface KeptPeek {
  readonly key: string;
  readonly peek: HoverPeekView;
  readonly loadedAt: number;
}

interface HoveredRow {
  readonly item: InboxItem;
  /** The state of the row that `peek` belongs to. */
  readonly key: string;
  /** Missing while it loads, `null` when the row itself is all there is to show. */
  readonly peek: HoverPeekView | null | undefined;
}

function toPeekKey(item: InboxItem, revision: number): string {
  return [item.rev, item.arrivedAt, item.unread, item.avatarUrl, revision].join(":");
}

function createKeptPeeks() {
  const peeks = new Map<string, KeptPeek>();
  return {
    get: (id: string) => peeks.get(id),
    /** An invite is kept only for a moment, as the events it overlaps can change without it. */
    find: (item: InboxItem, revision: number) => {
      const kept = peeks.get(item.id);
      if (kept?.key !== toPeekKey(item, revision)) return undefined;
      const isTooOld = performance.now() - kept.loadedAt > MAX_INVITE_AGE_MS;
      return item.kind === "calendar" && isTooOld ? undefined : kept.peek;
    },
    keep: (id: string, key: string, peek: HoverPeekView) => {
      peeks.delete(id);
      peeks.set(id, { key, peek, loadedAt: performance.now() });
      const [oldestId] = peeks.keys();
      if (peeks.size > MAX_KEPT_PEEKS && oldestId !== undefined) peeks.delete(oldestId);
    },
  };
}

/**
 * The row the card is for, with its peek. React draws a store before the next frame, which is when
 * the card moves. The first answer stays until the row itself changes, so an open card keeps its
 * height; later ones wait for the next time it opens.
 */
function createHoveredRow() {
  let row: HoveredRow | null = null;
  let latestLoad = 0;
  const keptPeeks = createKeptPeeks();
  const listeners = new Set<() => void>();
  const update = (next: HoveredRow) => {
    row = next;
    for (const listener of listeners) listener();
  };
  const load = async (id: string, key: string): Promise<HoverPeekView | null> => {
    const peek = await callDaemonRpc<HoverPeekView | null>("inbox.hoverPeek", { id }).catch(
      () => null,
    );
    if (peek === null) return null;
    keptPeeks.keep(id, key, peek);
    if (peek.kind === "channel") await preloadFileStarts(peek.messages);
    if (row?.item.id === id && row.key === key && row.peek === undefined) update({ ...row, peek });
    return peek;
  };
  return {
    get: () => row,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    open: (item: InboxItem, revision: number) => {
      update({
        item,
        key: toPeekKey(item, revision),
        peek: isFolderRow(item) ? null : keptPeeks.find(item, revision),
      });
    },
    preload: (item: InboxItem, revision: number) => {
      if (isFolderRow(item)) return;
      const kept = keptPeeks.find(item, revision);
      if (kept === undefined) void load(item.id, toPeekKey(item, revision));
      else if (kept.kind === "channel") void preloadFileStarts(kept.messages);
    },
    loadOpened: (id: string, key: string) => {
      latestLoad += 1;
      const thisLoad = latestLoad;
      void load(id, key).then((peek) => {
        if (thisLoad !== latestLoad) return;
        if (row?.item.id !== id || (row.peek !== undefined && row.key === key)) return;
        update({ ...row, key, peek: peek ?? row.peek ?? null });
      });
    },
    stopWaiting: (id: string) => {
      if (row?.item.id !== id || row.peek !== undefined) return;
      const kept = keptPeeks.get(id);
      const isWaitingForFiles = kept?.key === row.key && kept.peek.kind === "channel";
      update({ ...row, peek: isWaitingForFiles ? kept.peek : null });
    },
  };
}

function canPeekAt(
  id: string,
  items: ReadonlyArray<InboxItem>,
  selectedId: string | null,
): boolean {
  return id !== selectedId && items.some((item) => item.id === id);
}

/** Whether the row is still where the pointer or the keyboard is, and was not settled meanwhile. */
function isPointedAt(id: string): boolean {
  const row = `[data-inbox-id="${CSS.escape(id)}"]`;
  return document.querySelector(`${row}:is(:hover, :focus, :focus-within)`) !== null;
}

/** The hover card beside the list. It loads each time it opens and stays away from the open item. */
export function useHoverPeek(
  items: ReadonlyArray<InboxItem>,
  selectedId: string | null,
  revision: number,
) {
  const [controller] = useState(() => createHoverCardController<InboxItem>());
  const [hoveredRow] = useState(createHoveredRow);
  const hovered = useSyncExternalStore(hoveredRow.subscribe, hoveredRow.get);
  const item = items.find((entry) => entry.id === hovered?.item.id) ?? hovered?.item ?? null;
  const [isOpen, setIsOpen] = useState(false);
  const preloadTimer = useRef(0);
  const opened = isOpen ? item : null;
  const openedId = opened?.id;
  const openedKey = opened === null ? "" : toPeekKey(opened, revision);
  const isLoadable = opened !== null && !isFolderRow(opened);
  const isOverOpenItem = isOpen && item?.id === selectedId;

  useEffect(() => {
    if (openedId === undefined) return;
    prefetchMailDetail(openedId);
    if (!isLoadable) return;
    hoveredRow.loadOpened(openedId, openedKey);
  }, [hoveredRow, openedId, openedKey, isLoadable]);

  useEffect(() => {
    if (openedId === undefined) return;
    const timer = window.setTimeout(() => hoveredRow.stopWaiting(openedId), MAX_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, [hoveredRow, openedId]);

  useEffect(() => () => window.clearTimeout(preloadTimer.current), []);

  useEffect(() => {
    if (isOverOpenItem) controller.close();
  }, [controller, isOverOpenItem]);

  const preloadAround = (id: string) => {
    window.clearTimeout(preloadTimer.current);
    preloadTimer.current = window.setTimeout(() => {
      const index = items.findIndex((entry) => entry.id === id);
      for (const nearby of items.slice(Math.max(0, index - 1), index + 2)) {
        hoveredRow.preload(nearby, revision);
      }
    }, PRELOAD_DELAY_MS);
  };

  const onOpenChange = (open: boolean, details: { readonly cancel: () => void }) => {
    const next = open ? controller.getPayload() : undefined;
    if (next !== undefined && !(canPeekAt(next.id, items, selectedId) && isPointedAt(next.id))) {
      details.cancel();
      return;
    }
    if (next !== undefined) hoveredRow.open(next, revision);
    setIsOpen(open);
  };

  const onPayloadChange = (payload: unknown) => {
    if (payload === undefined) return;
    const next = payload as InboxItem;
    if (next.id === selectedId) {
      controller.close();
      return;
    }
    if (next.id !== hovered?.item.id) hoveredRow.open(next, revision);
  };

  return { controller, item, peek: hovered?.peek, preloadAround, onOpenChange, onPayloadChange };
}
