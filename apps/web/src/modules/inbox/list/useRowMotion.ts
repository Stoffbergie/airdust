import { type RefObject, useLayoutEffect, useRef } from "react";

import type { InboxItem } from "../../../workspace/workspaceTypes.ts";
import { isSettledChat } from "../../chat/list/chatList.ts";
import type { InboxLines } from "../../settings/look.ts";
import { FLAGGED_GROUP } from "../inboxItems.ts";
import { findHeadingTop, findRowTop, type InboxGroup, projectScrollTop } from "./inboxRows.ts";

const CLOSE_GAP = { duration: 200, easing: "cubic-bezier(.3,0,.2,1)" } as const;
const FADE_IN = { duration: 120, delay: 120, easing: "ease-out", fill: "backwards" } as const;
const MOTION_ID = "row-motion";
/** More rows than this changing place at once is another list, not something that happened in it. */
const MOST_MOVED_ROWS = 3;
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

/** How far something still is from its place, on the way from an earlier one. */
function readRunningOffset(element: HTMLElement): number {
  const isRunning = element.getAnimations().some(({ id }) => id === MOTION_ID);
  return isRunning ? new DOMMatrix(getComputedStyle(element).transform).m42 : 0;
}

function slideFrom(element: HTMLElement, offset: number): void {
  const frames = [{ transform: `translateY(${String(offset)}px)` }, { transform: "none" }];
  element.animate(frames, { ...CLOSE_GAP, id: MOTION_ID });
}

/** How far everything in the list was from its new place, by its id or the name of its heading. */
interface Distances {
  readonly rows: ReadonlyMap<string, number>;
  readonly headings: ReadonlyMap<string, number>;
}

/** What is looked at: the groups as they are, and how far the list is scrolled. */
interface ScrolledLayout {
  readonly groups: ReadonlyArray<InboxGroup>;
  readonly scrollTop: number;
}

/** Measures it in sight, for what stayed in the list. */
function measureDistances(before: ScrolledLayout, after: ScrolledLayout): Distances {
  const scrolledBy = after.scrollTop - before.scrollTop;
  const places = readPlaces(before.groups);
  const rows = new Map<string, number>();
  for (const [id, { top }] of readPlaces(after.groups)) {
    const from = places.get(id);
    if (from !== undefined) rows.set(id, from.top - top + scrolledBy);
  }
  const headings = new Map<string, number>();
  for (const group of after.groups) {
    const from = before.groups.find(({ name }) => name === group.name);
    if (from === undefined) continue;
    const fromTop = findHeadingTop(from, before.scrollTop);
    headings.set(group.name, fromTop - findHeadingTop(group, after.scrollTop) + scrolledBy);
  }
  return { rows, headings };
}

function findDistance(element: HTMLElement, { rows, headings }: Distances): number | undefined {
  const { row, heading } = element.dataset;
  return row === undefined ? headings.get(heading ?? "") : rows.get(row);
}

/** Whether something moves. What has too far to go appears in its new place instead. */
function isWithinReach(distance: number): boolean {
  return Math.abs(distance) >= 1 && Math.abs(distance) <= FURTHEST_PX;
}

function fadeIn(element: HTMLElement): void {
  element.animate([{ opacity: 0 }, { opacity: 1 }], FADE_IN);
}

/**
 * Has the rows and headings around one that moved close its gap together, while that one fades in
 * where it landed. It goes along with what is below it, which makes room for it.
 */
function animateList(list: HTMLElement, distances: Distances, movedIds: ReadonlySet<string>): void {
  let offsetBelow = 0;
  const elements = list.querySelectorAll<HTMLElement>("[data-row], [data-heading]");
  for (const element of [...elements].toReversed()) {
    const distance = findDistance(element, distances);
    const isArriving = distance === undefined || movedIds.has(element.dataset["row"] ?? "");
    const travelled = isArriving ? offsetBelow : distance;
    const isSliding = isWithinReach(travelled);
    const runningOffset = isArriving ? 0 : readRunningOffset(element);
    offsetBelow = (isSliding ? travelled : 0) + runningOffset;
    const isInPlace = distance !== undefined && Math.abs(distance) < 1;
    if (isArriving && !isInPlace) fadeIn(element);
    if (isSliding) slideFrom(element, offsetBelow);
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
    const moved = [...after].filter(([id, place]) => hasMoved(before.get(id), place));
    if (moved.length > MOST_MOVED_ROWS) return;
    const movedIds = new Set(moved.map(([id]) => id));
    const distances = measureDistances(
      { groups: shown.groups, scrollTop },
      { groups, scrollTop: scrollTopRef.current },
    );
    animateList(list, distances, movedIds);
  }, [listRef, scrollTopRef, listKey, lines, groups]);
}
