import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";

import { ROW_HEIGHT } from "../../../ui/behaviour/useRowsInView.ts";
import type { InboxItem } from "../../../workspace/workspaceTypes.ts";
import { isSettledChat } from "../../chat/list/chatList.ts";
import type { InboxLines } from "../../settings/look.ts";
import { FLAGGED_GROUP } from "../inboxItems.ts";
import { findHeadingTop, findRowTop, type InboxGroup, projectScrollTop } from "./inboxRows.ts";
import { endExits, showExit } from "./rowExit.ts";
import { readTravelTime, RowJourneys, type Trip } from "./rowJourney.ts";
import { slide, slideAlong } from "./slide.ts";
import type { RowButtons } from "./useRowButtons.ts";

const FADE_IN = { duration: 120, delay: 120, easing: "ease-out", fill: "backwards" } as const;
/** More rows than this changing place at once is another list, not something that happened in it. */
const MOST_MOVED_ROWS = 8;
/** As far as rows go when that many come back above them, with their headings. */
const FURTHEST_PX = 520;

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

/** How the list makes room, in the same time as a row that travels over it. */
interface Movement {
  readonly distances: Distances;
  readonly movedIds: ReadonlySet<string>;
  readonly durationMs: number;
}

/**
 * Has the rows and headings around one that moved close its gap together, while that one fades in
 * where it landed unless it travels there. It goes along with what is below it.
 */
function animateList(list: HTMLElement, journeys: RowJourneys, movement: Movement): void {
  const { distances, movedIds, durationMs } = movement;
  let below: HTMLElement | undefined;
  const elements = list.querySelectorAll<HTMLElement>("[data-row], [data-heading]");
  for (const element of [...elements].toReversed()) {
    const id = element.dataset["row"];
    if (id !== undefined && journeys.has(id)) continue;
    const distance = findDistance(element, distances);
    const isArriving = distance === undefined || movedIds.has(id ?? "");
    if (isArriving) {
      slideAlong(element, below);
      if (distance === undefined || Math.abs(distance) >= 1) fadeIn(element);
    } else if (isWithinReach(distance)) {
      slide(element, distance, durationMs);
    }
    below = element;
  }
}

/** Whether a person moved a row to another part of the list, and not something that came in. */
function isTrip(before: RowPlace, { item }: RowPlace): boolean {
  if (readPart(before.item) === readPart(item)) return false;
  return readPart(item) === "settled" || before.item.arrivedAt >= item.arrivedAt;
}

interface ListRefs {
  readonly listRef: RefObject<HTMLElement | null>;
  /** The layer over the rows in which a row travels. */
  readonly travelRef: RefObject<HTMLElement | null>;
  readonly scrollTopRef: RefObject<number>;
  readonly buttons: RowButtons;
}

function readRowElements(list: HTMLElement): Map<string, HTMLElement> {
  const rows = [...list.querySelectorAll<HTMLElement>("[data-row]")];
  return new Map(rows.map((row) => [row.dataset["row"] ?? "", row]));
}

/** The place itself, or for one out of sight just past the edge of the list on that side. */
function keepNear(list: HTMLElement, top: number): number {
  const { scrollTop, clientHeight } = list;
  return Math.min(Math.max(top, scrollTop - ROW_HEIGHT), scrollTop + clientHeight);
}

function findRow(list: HTMLElement, id: string): HTMLElement | undefined {
  return list.querySelector<HTMLElement>(`[data-row="${CSS.escape(id)}"]`) ?? undefined;
}

/** Plans the way of a row that changes places. */
function planTrip(
  list: HTMLElement,
  id: string,
  { from, to }: { from: number; to: number },
): Omit<Trip, "left" | "hasButtons"> {
  const start = keepNear(list, from);
  const top = keepNear(list, to);
  return { id, landing: findRow(list, id), top, distance: start - top };
}

/** What changed in a list: where its rows were and are, and how far it was scrolled for that. */
interface Change {
  readonly before: ReadonlyMap<string, RowPlace>;
  readonly after: ReadonlyMap<string, RowPlace>;
  readonly scrolledBy: number;
  /** The rows as they were drawn before. */
  readonly rows: ReadonlyMap<string, HTMLElement>;
  readonly buttons: RowButtons;
}

/** Has the rows that left the list go off to the side, unless so many did that it is no event. */
function showExits(list: HTMLElement, layer: HTMLElement, journeys: RowJourneys, change: Change) {
  const { before, after, scrolledBy, rows, buttons } = change;
  endExits(layer, (id) => after.has(id));
  const gone = [...before].filter(([id]) => !after.has(id));
  const { scrollTop, clientHeight } = list;
  for (const [id, place] of gone) {
    if (journeys.has(id)) {
      journeys.leave(id, scrolledBy);
      continue;
    }
    const row = rows.get(id);
    const top = place.top + scrolledBy;
    const isInSight = top > scrollTop - ROW_HEIGHT && top < scrollTop + clientHeight;
    if (row === undefined || !isInSight || gone.length > MOST_MOVED_ROWS) continue;
    showExit(layer, { id, row, top, hasButtons: buttons.areShownOn(id, row) });
  }
}

/**
 * Sends a row that changes places on its way, and takes the ones along that are on theirs. Says how
 * long that takes.
 */
function startJourneys(
  list: HTMLElement,
  layer: HTMLElement,
  journeys: RowJourneys,
  { before, after, scrolledBy, rows, buttons }: Change,
): number {
  let durationMs = readTravelTime(0);
  const startedIds = new Set<string>();
  for (const [id, place] of after) {
    const old = before.get(id);
    if (old === undefined || !isTrip(old, place)) continue;
    const from = old.top + scrolledBy;
    const left = rows.get(id);
    const way = planTrip(list, id, { from, to: place.top });
    const trip = { ...way, left, hasButtons: buttons.areShownOn(id, left) };
    durationMs = readTravelTime(trip.distance);
    journeys.start(layer, trip);
    startedIds.add(id);
  }
  for (const [id, { top }] of after) {
    if (startedIds.has(id) || !journeys.has(id)) continue;
    const detour = { top: keepNear(list, top), scrolledBy, landing: findRow(list, id) };
    journeys.follow(id, detour, durationMs);
  }
  return durationMs;
}

/**
 * Takes the rows on their way along to their places, or to the edge of the list, after it scrolled
 * or rendered other rows. Only scrolling changes the edge: what is being rendered may take room
 * from the list for a moment.
 */
function followList(
  list: HTMLElement,
  journeys: RowJourneys,
  groups: ReadonlyArray<InboxGroup>,
  cause: "scroll" | "render",
): void {
  if (journeys.isEmpty()) return;
  for (const [id, { top }] of readPlaces(groups)) {
    if (!journeys.has(id)) continue;
    const landing = findRow(list, id);
    const place = keepNear(list, top);
    const isOnCourse = cause === "render" || journeys.isBoundFor(id, place);
    if (isOnCourse && journeys.isBecoming(id, landing)) continue;
    const detour = { top: place, scrolledBy: 0, landing };
    journeys.follow(id, detour, readTravelTime(0));
  }
}

function useScrollFollow(
  listRef: RefObject<HTMLElement | null>,
  shownRef: RefObject<ShownLayout>,
  journeys: RowJourneys,
): void {
  useEffect(() => {
    const list = listRef.current;
    if (list === null) return;
    const follow = () => followList(list, journeys, shownRef.current.groups, "scroll");
    list.addEventListener("scroll", follow, { passive: true });
    return () => list.removeEventListener("scroll", follow);
  }, [listRef, shownRef, journeys]);
}

/** Gives the layer the height of the list, for a row on its way not to make that any longer. */
function fitLayer(list: HTMLElement, layer: HTMLElement): void {
  layer.style.height = `${String(list.scrollHeight)}px`;
}

/**
 * Keeps what is being looked at in its place while rows come and go around it, and shows what
 * moved. Nothing moves when another list or another look is opened, or in one without a name.
 */
export function useRowMotion(refs: ListRefs, layout: ShownLayout): void {
  const { listRef, travelRef, scrollTopRef, buttons } = refs;
  const { listKey, lines, groups } = layout;
  const shownRef = useRef(layout);
  const rowsRef = useRef<ReadonlyMap<string, HTMLElement>>(new Map());
  const [journeys] = useState(() => new RowJourneys());
  useLayoutEffect(() => {
    const shown = shownRef.current;
    shownRef.current = { listKey, lines, groups };
    const list = listRef.current;
    const layer = travelRef.current;
    const isSameList = listKey !== undefined && shown.listKey === listKey;
    if (list === null || layer === null || shown.groups === groups) return;
    layer.style.height = "";
    if (!isSameList) {
      journeys.endAll();
      return;
    }
    const scrollTop = scrollTopRef.current;
    const scrollTo = (top: number) => {
      if (top === scrollTop) return;
      list.scrollTop = top;
      scrollTopRef.current = list.scrollTop;
    };
    if (shown.lines !== lines) {
      journeys.endAll();
      scrollTo(projectScrollTop(scrollTop, shown.groups, groups));
      return;
    }
    const before = readPlaces(shown.groups);
    const after = readPlaces(groups);
    if (scrollTop > 0) scrollTo(scrollTop + measureShift(before, after, scrollTop));
    const moved = [...after].filter(([id, place]) => hasMoved(before.get(id), place));
    const isReduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (isReduced || moved.length > MOST_MOVED_ROWS) {
      journeys.endAll();
      return;
    }
    const movedIds = new Set(moved.map(([id]) => id));
    const scrolledBy = scrollTopRef.current - scrollTop;
    const distances = measureDistances(
      { groups: shown.groups, scrollTop },
      { groups, scrollTop: scrollTopRef.current },
    );
    const change = { before, after, scrolledBy, rows: rowsRef.current, buttons };
    showExits(list, layer, journeys, change);
    const durationMs = startJourneys(list, layer, journeys, change);
    if (layer.childElementCount > 0) fitLayer(list, layer);
    animateList(list, journeys, { distances, movedIds, durationMs });
  }, [listRef, travelRef, scrollTopRef, buttons, journeys, listKey, lines, groups]);
  useLayoutEffect(() => {
    const list = listRef.current;
    if (list === null) return;
    rowsRef.current = readRowElements(list);
    followList(list, journeys, groups, "render");
  });
  useScrollFollow(listRef, shownRef, journeys);
}
