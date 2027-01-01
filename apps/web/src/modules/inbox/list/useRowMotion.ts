import { type RefObject, useLayoutEffect, useRef } from "react";

import type { InboxItem } from "../../../workspace/workspaceTypes.ts";
import { isSettledChat } from "../../chat/list/chatList.ts";
import type { InboxLines } from "../../settings/look.ts";
import { FLAGGED_GROUP } from "../inboxItems.ts";
import { findRowTop, type InboxGroup, projectScrollTop } from "./inboxRows.ts";

const CLOSE_GAP = { duration: 150, easing: "cubic-bezier(.2,0,0,1)" } as const;
const FADE_IN = { duration: 120, delay: 70, easing: "ease-out", fill: "backwards" } as const;
const MOTION_ID = "row-motion";
/** More rows than this changing place at once is another list, not something that happened in it. */
const MOST_MOVED_ROWS = 3;
/** A row that has further to go than this appears in its new place instead of crossing the list. */
const FURTHEST_PX = 130;

interface ShownLayout {
  readonly listKey: string | undefined;
  readonly lines: InboxLines;
  readonly groups: ReadonlyArray<InboxGroup>;
}

interface RowPlace {
  readonly item: InboxItem;
  readonly top: number;
}

function readPlaces(groups: ReadonlyArray<InboxGroup>): ReadonlyMap<string, RowPlace> {
  return new Map(
    groups.flatMap((group) =>
      group.items.map((item, offset) => [item.id, { item, top: findRowTop(group, offset) }]),
    ),
  );
}

function readPart(item: InboxItem): "flagged" | "settled" | "new" {
  if (item.group === FLAGGED_GROUP) return "flagged";
  return isSettledChat(item) ? "settled" : "new";
}

/** Whether a row went elsewhere in the list by itself, instead of making room for another. */
function hasMoved(before: RowPlace | undefined, { item }: RowPlace): boolean {
  if (before === undefined) return true;
  return before.item.arrivedAt !== item.arrivedAt || readPart(before.item) !== readPart(item);
}

/** How far the first row in sight that stays in its place among the others went down. */
function measureShift(
  before: ReadonlyMap<string, RowPlace>,
  after: ReadonlyMap<string, RowPlace>,
  scrollTop: number,
): number {
  for (const [id, place] of before) {
    const next = after.get(id);
    if (place.top < scrollTop || next === undefined || hasMoved(place, next)) continue;
    return next.top - place.top;
  }
  return 0;
}

function readRunningOffset(row: HTMLElement): number {
  const running = row.getAnimations().filter(({ id }) => id === MOTION_ID);
  if (running.length === 0) return 0;
  const offset = new DOMMatrix(getComputedStyle(row).transform).m42;
  for (const animation of running) animation.cancel();
  return offset;
}

function slideFrom(row: HTMLElement, distance: number): void {
  const offset = distance + readRunningOffset(row);
  if (Math.abs(offset) < 1 || Math.abs(offset) > FURTHEST_PX) return;
  const frames = [{ transform: `translateY(${String(offset)}px)` }, { transform: "none" }];
  row.animate(frames, { ...CLOSE_GAP, id: MOTION_ID });
}

/** Has the rows around one that moved close its gap, while that one fades in where it landed. */
function animateRows(
  list: HTMLElement,
  before: ReadonlyMap<string, RowPlace>,
  after: ReadonlyMap<string, RowPlace>,
  scrolledBy: number,
): void {
  const moved = [...after].filter(([id, place]) => hasMoved(before.get(id), place));
  if (moved.length > MOST_MOVED_ROWS) return;
  const movedIds = new Set(moved.map(([id]) => id));
  for (const row of list.querySelectorAll<HTMLElement>("[data-row]")) {
    const id = row.dataset["row"] ?? "";
    const from = before.get(id);
    const to = after.get(id);
    if (to === undefined) continue;
    const distance = from === undefined ? 0 : from.top - to.top + scrolledBy;
    if (!movedIds.has(id)) slideFrom(row, distance);
    else if (from === undefined || Math.abs(distance) >= 1) {
      row.animate([{ opacity: 0 }, { opacity: 1 }], FADE_IN);
    }
  }
}

/**
 * Keeps what is being looked at in its place while rows come and go around it, and shows what
 * moved. Nothing moves when another list or another look is opened, or in one without a name.
 */
export function useRowMotion(
  listRef: RefObject<HTMLElement | null>,
  scrollTopRef: RefObject<number>,
  layout: ShownLayout,
): void {
  const { listKey, lines, groups } = layout;
  const shownRef = useRef(layout);
  useLayoutEffect(() => {
    const shown = shownRef.current;
    shownRef.current = { listKey, lines, groups };
    const list = listRef.current;
    const isSameList = listKey !== undefined && shown.listKey === listKey;
    if (list === null || shown.groups === groups || !isSameList) return;
    const scrollTop = scrollTopRef.current;
    const scrollTo = (top: number) => {
      if (top === scrollTop) return;
      list.scrollTop = top;
      scrollTopRef.current = list.scrollTop;
    };
    if (shown.lines !== lines) {
      scrollTo(projectScrollTop(scrollTop, shown.groups, groups));
      return;
    }
    const before = readPlaces(shown.groups);
    const after = readPlaces(groups);
    if (scrollTop > 0) scrollTo(scrollTop + measureShift(before, after, scrollTop));
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    animateRows(list, before, after, scrollTopRef.current - scrollTop);
  }, [listRef, scrollTopRef, listKey, lines, groups]);
}
