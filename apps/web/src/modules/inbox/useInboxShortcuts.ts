import { useEffect, useRef } from "react";

import { type KeyActions, useSingleKeyShortcuts } from "../../window/useSingleKeyShortcuts.ts";
import type { InboxItem } from "../../workspace/workspaceTypes.ts";
import { isSettledChat } from "../chat/list/chatList.ts";
import {
  canArchiveSettled,
  isFlaggedChat,
  isFolderRow,
  isSettledInFlagged,
  readPlaceChange,
} from "./inboxItems.ts";
import { readMarkedItem } from "./inboxMarks.ts";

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
  readonly onUndo: () => void;
}

/** A flagged item stays open when it is settled, so that pressing again must not write in the chat. */
function pickSettleKey(options: InboxShortcutOptions, item: InboxItem): (() => void) | undefined {
  const placeChange = readPlaceChange(item);
  if (placeChange === "settle") return () => options.onSettle(item.id);
  return placeChange === undefined ? () => undefined : undefined;
}

/**
 * The keys that put an item away. On a flagged chat they do nothing, also not write in it, and its
 * flag counts from the moment it was pressed.
 */
function pickPlaceKeys(options: InboxShortcutOptions, item: InboxItem): KeyActions {
  const snooze = () => {
    if (!isFlaggedChat(readMarkedItem(item))) options.onOpenSnooze();
  };
  const canArchive = isFlaggedChat(item) || !isSettledChat(item) || canArchiveSettled(item);
  return {
    e: pickSettleKey(options, item),
    a: canArchive ? () => options.onArchive(item.id) : undefined,
    h: snooze,
  };
}

function buildTriageKeys(options: InboxShortcutOptions, item: InboxItem): KeyActions {
  const remove = () => options.onDelete(item.id);
  const toggleUnread = () => void options.onSetUnread(item.id, !readMarkedItem(item).unread);
  const everywhere = {
    ...pickPlaceKeys(options, item),
    s: () => options.onToggleFlag(item.id),
  };
  if (isSettledChat(item) && !item.flagged) return everywhere;
  const canMarkUnread = item.kind !== "reminder" && !isSettledInFlagged(item);
  return {
    ...everywhere,
    u: canMarkUnread ? toggleUnread : undefined,
    backspace: remove,
    delete: remove,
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
      : buildTriageKeys(options, selectedItem);
  useSingleKeyShortcuts(options.enabled, {
    ...triageKeys,
    j: () => move(1),
    k: () => move(-1),
    "mod+z": options.onUndo,
    arrowdown: () => move(1),
    arrowup: () => move(-1),
  });
}
