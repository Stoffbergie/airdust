import { useMemo, useState } from "react";

import type { InboxLines } from "./look.ts";
import { LINE_HEIGHT, ROW_HEIGHT, type RowsInView } from "./useRowsInView.ts";
import type { InboxItem } from "./workspaceTypes.ts";

/** The sizes of the inbox in pixels, which say where a row is before it is rendered. */
export interface InboxSizes {
  readonly padding: number;
  readonly rowHeight: number;
  readonly rowGap: number;
  readonly labelHeight: number;
  readonly groupMargin: number;
}

export const INBOX_SIZES: Readonly<Record<InboxLines, InboxSizes>> = {
  two: {
    padding: 8,
    rowHeight: ROW_HEIGHT,
    rowGap: LINE_HEIGHT - ROW_HEIGHT,
    labelHeight: 21.25,
    groupMargin: 12,
  },
  one: { padding: 4, rowHeight: 30, rowGap: 0, labelHeight: 29, groupMargin: 0 },
};

export interface InboxGroup {
  readonly name: string;
  readonly items: ReadonlyArray<InboxItem>;
  readonly firstIndex: number;
  /** Where the group starts and ends, in pixels from the top of the list. */
  readonly top: number;
  readonly bottom: number;
}

/** Puts the items under their days, and works out where each day is in the list. */
export function groupItems(
  items: ReadonlyArray<InboxItem>,
  sizes: InboxSizes,
): ReadonlyArray<InboxGroup> {
  const { rowHeight, rowGap, labelHeight } = sizes;
  let firstIndex = 0;
  let top = sizes.padding;
  return [...Map.groupBy(items, (item) => item.group)].map(([name, inGroup]) => {
    const bottom = top + labelHeight + inGroup.length * (rowHeight + rowGap) - rowGap;
    const group = { name, items: inGroup, firstIndex, top, bottom };
    firstIndex += inGroup.length;
    top = bottom + rowGap + sizes.groupMargin;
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
export function measureGroupSpace(
  after: InboxGroup | undefined,
  last: InboxGroup,
  sizes: InboxSizes,
): number {
  return last.bottom - (after === undefined ? sizes.padding : after.bottom + sizes.rowGap);
}

function findIdsInView(
  groups: ReadonlyArray<InboxGroup>,
  inView: RowsInView,
  sizes: InboxSizes,
): ReadonlySet<string> {
  const lineHeight = sizes.rowHeight + sizes.rowGap;
  const ids = groups.flatMap(({ items, top }) => {
    const rowsTop = top + sizes.labelHeight;
    const first = Math.floor((inView.top - rowsTop) / lineHeight);
    const last = Math.floor((inView.bottom - rowsTop) / lineHeight);
    return items.slice(Math.max(0, first), Math.max(0, last + 1)).map((item) => item.id);
  });
  return new Set(ids);
}

function rowTopInGroup(group: InboxGroup, offset: number, sizes: InboxSizes): number {
  return group.top + sizes.labelHeight + offset * (sizes.rowHeight + sizes.rowGap);
}

/** Finds where to scroll in the new layout so the row at `scrollTop` stays in place. */
export function projectScrollTop(
  scrollTop: number,
  from: { readonly groups: ReadonlyArray<InboxGroup>; readonly sizes: InboxSizes },
  to: { readonly groups: ReadonlyArray<InboxGroup>; readonly sizes: InboxSizes },
): number {
  if (scrollTop <= 0) return 0;
  let anchorId: string | undefined;
  let fraction = 0;
  const fromLine = from.sizes.rowHeight + from.sizes.rowGap;
  for (const group of from.groups) {
    if (group.bottom < scrollTop) continue;
    const rowsTop = group.top + from.sizes.labelHeight;
    const rawIndex = Math.max(
      0,
      Math.min(group.items.length - 1, Math.floor((scrollTop - rowsTop) / fromLine)),
    );
    anchorId = group.items[rawIndex]?.id;
    fraction = Math.max(
      0,
      Math.min(1, (scrollTop - rowTopInGroup(group, rawIndex, from.sizes)) / fromLine),
    );
    break;
  }
  if (anchorId === undefined) return scrollTop;
  const toLine = to.sizes.rowHeight + to.sizes.rowGap;
  for (const group of to.groups) {
    const index = group.items.findIndex((item) => item.id === anchorId);
    if (index === -1) continue;
    return Math.max(0, Math.round(rowTopInGroup(group, index, to.sizes) + fraction * toLine));
  }
  return scrollTop;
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
  sizes: InboxSizes,
): ReadonlyArray<number> {
  const [last, setLast] = useState({ items, groups, inView, sizes, heldIds: NO_IDS });
  if (last.items !== items) {
    setLast({
      items,
      groups,
      inView,
      sizes,
      heldIds: findIdsInView(last.groups, last.inView, last.sizes),
    });
  } else if (last.inView !== inView || last.sizes !== sizes) {
    setLast({ items, groups, inView, sizes, heldIds: NO_IDS });
  }
  const { heldIds } = last;
  return useMemo(() => {
    if (heldIds.size === 0) return [];
    return [...items.keys()].filter((index) => heldIds.has(items[index]!.id));
  }, [items, heldIds]);
}
