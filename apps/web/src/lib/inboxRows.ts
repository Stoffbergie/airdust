import { useMemo, useState } from "react";

import { LINE_HEIGHT, ROW_HEIGHT, type RowsInView } from "./useRowsInView.ts";
import type { InboxItem } from "./workspaceTypes.ts";

const LIST_PADDING = 8;
const LIST_GAP = LINE_HEIGHT - ROW_HEIGHT;
const GROUP_MARGIN = 12;
export const GROUP_LABEL_HEIGHT = 21.25;

export interface InboxGroup {
  readonly name: string;
  readonly items: ReadonlyArray<InboxItem>;
  readonly firstIndex: number;
  /** Where the group starts and ends, in pixels from the top of the list. */
  readonly top: number;
  readonly bottom: number;
}

/** Puts the items under their days, and works out where each day is in the list. */
export function groupItems(items: ReadonlyArray<InboxItem>): ReadonlyArray<InboxGroup> {
  let firstIndex = 0;
  let top = LIST_PADDING;
  return [...Map.groupBy(items, (item) => item.group)].map(([name, inGroup]) => {
    const bottom = top + GROUP_LABEL_HEIGHT + inGroup.length * LINE_HEIGHT - LIST_GAP;
    const group = { name, items: inGroup, firstIndex, top, bottom };
    firstIndex += inGroup.length;
    top = bottom + LIST_GAP + GROUP_MARGIN;
    return group;
  });
}

/** Whether a group has rows to render: near the screen, or kept wherever the list is scrolled. */
export function isGroupNear(
  group: InboxGroup,
  inView: RowsInView,
  kept: ReadonlyArray<number>,
): boolean {
  const { firstIndex, items } = group;
  const isOnScreen = group.bottom > inView.top && group.top < inView.bottom;
  return (
    isOnScreen || kept.some((index) => index >= firstIndex && index < firstIndex + items.length)
  );
}

/** The room that groups which are not rendered take up after another one, or from the top. */
export function measureGroupSpace(after: InboxGroup | undefined, last: InboxGroup): number {
  return last.bottom - (after === undefined ? LIST_PADDING : after.bottom + LIST_GAP);
}

function findIdsInView(groups: ReadonlyArray<InboxGroup>, inView: RowsInView): ReadonlySet<string> {
  const ids = groups.flatMap(({ items, top }) => {
    const rowsTop = top + GROUP_LABEL_HEIGHT;
    const first = Math.floor((inView.top - rowsTop) / LINE_HEIGHT);
    const last = Math.floor((inView.bottom - rowsTop) / LINE_HEIGHT);
    return items.slice(Math.max(0, first), Math.max(0, last + 1)).map((item) => item.id);
  });
  return new Set(ids);
}

const NO_IDS: ReadonlySet<string> = new Set();

/**
 * Finds the rows that were near the screen just before others came in or left above them. While
 * those stay rendered the browser keeps them where they are, however far they moved down the list.
 */
export function useHeldRows(
  items: ReadonlyArray<InboxItem>,
  groups: ReadonlyArray<InboxGroup>,
  inView: RowsInView,
): ReadonlyArray<number> {
  const [last, setLast] = useState({ items, groups, inView, heldIds: NO_IDS });
  if (last.items !== items) {
    setLast({ items, groups, inView, heldIds: findIdsInView(last.groups, last.inView) });
  } else if (last.inView !== inView) {
    setLast({ items, groups, inView, heldIds: NO_IDS });
  }
  const { heldIds } = last;
  return useMemo(() => {
    if (heldIds.size === 0) return [];
    return [...items.keys()].filter((index) => heldIds.has(items[index]!.id));
  }, [items, heldIds]);
}
