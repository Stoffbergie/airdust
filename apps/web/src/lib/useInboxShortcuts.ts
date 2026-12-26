import { useEffect, useRef, useState } from "react";

import { isFolderRow, isPutAway } from "./inboxItems.ts";
import { type KeyActions, useSingleKeyShortcuts } from "./useSingleKeyShortcuts.ts";
import type { InboxItem } from "./workspaceTypes.ts";

interface InboxShortcutOptions {
  readonly enabled: boolean;
  readonly items: ReadonlyArray<InboxItem>;
  readonly selectedItem: InboxItem | null;
  readonly onSelectItem: (id: string, options: { readonly markRead: boolean }) => void;
  readonly onSettle: (id: string) => void;
  readonly onArchive: (id: string) => void;
  readonly onDelete: (id: string) => void;
  readonly onToggleFlag: (id: string) => void;
  readonly onSetUnread: (id: string, unread: boolean) => Promise<boolean>;
  readonly onOpenSnooze: () => void;
}

function buildTriageKeys(
  options: InboxShortcutOptions,
  item: InboxItem,
  toggleUnread: () => void,
): KeyActions {
  const remove = () => options.onDelete(item.id);
  return {
    e: isPutAway(item) ? undefined : () => options.onSettle(item.id),
    a: () => options.onArchive(item.id),
    h: options.onOpenSnooze,
    s: () => options.onToggleFlag(item.id),
    u: item.kind === "reminder" ? undefined : toggleUnread,
    backspace: remove,
    delete: remove,
  };
}

function useUnreadToggle({ selectedItem, onSetUnread }: InboxShortcutOptions): () => void {
  const [requested, setRequested] = useState<Pick<InboxItem, "id" | "rev" | "unread"> | null>(null);
  const isPending =
    requested !== null && requested.id === selectedItem?.id && requested.rev === selectedItem.rev;
  if (requested !== null && !isPending) setRequested(null);
  return () => {
    if (selectedItem === null) return;
    const { id, rev } = selectedItem;
    const request = { id, rev, unread: !(isPending ? requested : selectedItem).unread };
    setRequested(request);
    void onSetUnread(id, request.unread).then((isDone) => {
      if (!isDone) setRequested((prev) => (prev === request ? null : prev));
    });
  };
}

function findMoveTargetIndex(index: number, removedIndex: number, step: number): number {
  if (index >= 0) return index + step;
  if (removedIndex < 0) return step > 0 ? 0 : -1;
  return step > 0 ? removedIndex : removedIndex - 1;
}

/** Binds the keys that move through the list and act on whatever kind of item is open. */
export function useInboxShortcuts(options: InboxShortcutOptions): void {
  const { items, selectedItem } = options;
  const toggleUnread = useUnreadToggle(options);
  const lastSelectedRef = useRef<{ readonly id: string; readonly index: number } | null>(null);
  const selectedId = selectedItem?.id;
  const currentIndex = items.findIndex((item) => item.id === selectedId);
  useEffect(() => {
    if (currentIndex >= 0 && selectedId !== undefined) {
      lastSelectedRef.current = { id: selectedId, index: currentIndex };
    } else if (selectedId !== undefined) {
      lastSelectedRef.current = null;
    }
  }, [currentIndex, selectedId]);

  const move = (step: number) => {
    const index = items.findIndex((item) => item.id === selectedItem?.id);
    const last = lastSelectedRef.current;
    const isRemoved =
      index < 0 &&
      selectedItem === null &&
      last !== null &&
      !items.some(({ id }) => id === last.id);
    const targetIndex = findMoveTargetIndex(index, isRemoved ? last.index : -1, step);
    const next = items[targetIndex];
    if (next === undefined) return;
    options.onSelectItem(next.id, { markRead: false });
    document
      .querySelector(`[data-inbox-id="${CSS.escape(next.id)}"]`)
      ?.scrollIntoView({ block: "nearest" });
  };
  const triageKeys =
    selectedItem === null || isFolderRow(selectedItem)
      ? {}
      : buildTriageKeys(options, selectedItem, toggleUnread);
  useSingleKeyShortcuts(options.enabled, {
    ...triageKeys,
    j: () => move(1),
    k: () => move(-1),
    arrowdown: () => move(1),
    arrowup: () => move(-1),
  });
}
