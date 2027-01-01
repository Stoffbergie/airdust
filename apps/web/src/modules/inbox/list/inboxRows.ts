import { useMemo, useState } from "react";

import { LINE_HEIGHT, ROW_HEIGHT, type RowsInView } from "../../../ui/behaviour/useRowsInView.ts";
import type { InboxItem } from "../../../workspace/workspaceTypes.ts";
import { isSettledChat } from "../../chat/list/chatList.ts";
import type { InboxLines } from "../../settings/look.ts";

/** The sizes of the inbox in pixels, which say where a row is before it is rendered. */
interface InboxSizes {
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
  /** How its rows look. Settled chats are always on one line. */
  readonly lines: InboxLines;
  /** Where the group starts and ends, in pixels from the top of the list. */
  readonly top: number;
  readonly bottom: number;
}

/** What decides where the rows of a list are. */
export interface InboxLayout {
  readonly lines: InboxLines;
  /** Whether it is the list with the settled chats below what is new. */
  readonly isChats: boolean;
}

/** The height of the line that says there is nothing new. */
export const NOTHING_NEW_HEIGHT = 36;

/** Whether the list starts with the line that there is nothing new. */
export function hasNothingNew(items: ReadonlyArray<InboxItem>, { isChats }: InboxLayout): boolean {
  if (!isChats || items[0] === undefined || !isSettledChat(items[0])) return false;
  return items.every((item) => item.unreadInSettled !== "wanted");
}

/** Where the first group starts. */
function measureStart(hasNothingNewLine: boolean, { padding, rowGap }: InboxSizes): number {
  return padding + (hasNothingNewLine ? NOTHING_NEW_HEIGHT + rowGap : 0);
}

/** Puts the items under their headings, and works out where each of those is in the list. */
export function groupItems(
  items: ReadonlyArray<InboxItem>,
  layout: InboxLayout,
): ReadonlyArray<InboxGroup> {
  const list = INBOX_SIZES[layout.lines];
  let firstIndex = 0;
  let nextTop = measureStart(hasNothingNew(items, layout), list);
  return [...Map.groupBy(items, (item) => item.group)].map(([name, inGroup]) => {
    const isSettled = layout.isChats && isSettledChat(inGroup[0]!);
    const lines = isSettled ? "one" : layout.lines;
    const { rowHeight, rowGap, labelHeight, groupMargin } = INBOX_SIZES[lines];
    const top = firstIndex === 0 ? nextTop : nextTop + groupMargin;
    const bottom = top + labelHeight + inGroup.length * (rowHeight + rowGap) - rowGap;
    const group = { name, items: inGroup, firstIndex, lines, top, bottom };
    firstIndex += inGroup.length;
    nextTop = bottom + list.rowGap;
    return group;
  });
}

/** Where a row is, in pixels from the top of the list. */
export function findRowTop(group: InboxGroup, offset: number): number {
  const { labelHeight, rowHeight, rowGap } = INBOX_SIZES[group.lines];
  return group.top + labelHeight + offset * (rowHeight + rowGap);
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

/** The room that groups which are not rendered take up after another one, or from the first. */
export function measureGroupSpace(
  after: InboxGroup | undefined,
  [first, last]: readonly [InboxGroup, InboxGroup],
  lines: InboxLines,
): number {
  return last.bottom - (after === undefined ? first.top : after.bottom + INBOX_SIZES[lines].rowGap);
}

function findIdsInView(groups: ReadonlyArray<InboxGroup>, inView: RowsInView): ReadonlySet<string> {
  const ids = groups.flatMap((group) => {
    const { rowHeight, rowGap } = INBOX_SIZES[group.lines];
    const rowsTop = findRowTop(group, 0);
    const first = Math.floor((inView.top - rowsTop) / (rowHeight + rowGap));
    const last = Math.floor((inView.bottom - rowsTop) / (rowHeight + rowGap));
    return group.items.slice(Math.max(0, first), Math.max(0, last + 1)).map((item) => item.id);
  });
  return new Set(ids);
}

/** Finds where to scroll in the new layout so the row at `scrollTop` stays in place. */
export function projectScrollTop(
  scrollTop: number,
  from: ReadonlyArray<InboxGroup>,
  to: ReadonlyArray<InboxGroup>,
): number {
  const group = from.find(({ bottom }) => bottom >= scrollTop);
  if (scrollTop <= 0 || group === undefined) return Math.max(0, scrollTop);
  const fromLine = findRowTop(group, 1) - findRowTop(group, 0);
  const passed = (scrollTop - findRowTop(group, 0)) / fromLine;
  const index = Math.max(0, Math.min(group.items.length - 1, Math.floor(passed)));
  const fraction = Math.max(0, Math.min(1, passed - index));
  const anchorId = group.items[index]?.id;
  for (const next of to) {
    const place = next.items.findIndex((item) => item.id === anchorId);
    if (place === -1) continue;
    const toLine = findRowTop(next, 1) - findRowTop(next, 0);
    return Math.max(0, Math.round(findRowTop(next, place) + fraction * toLine));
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
  lines: InboxLines,
): ReadonlyArray<number> {
  const [last, setLast] = useState({ items, groups, inView, lines, heldIds: NO_IDS });
  if (last.items !== items) {
    setLast({
      items,
      groups,
      inView,
      lines,
      heldIds: findIdsInView(last.groups, last.inView),
    });
  } else if (last.inView !== inView || last.lines !== lines) {
    setLast({ items, groups, inView, lines, heldIds: NO_IDS });
  }
  const { heldIds } = last;
  return useMemo(() => {
    if (heldIds.size === 0) return [];
    return [...items.keys()].filter((index) => heldIds.has(items[index]!.id));
  }, [items, heldIds]);
}
