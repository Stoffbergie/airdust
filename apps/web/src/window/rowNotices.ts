// @effect-diagnostics globalDate:off globalTimers:off
import { type RefObject, useEffect, useMemo, useSyncExternalStore } from "react";

import { orderForDisplay } from "../modules/inbox/inboxItems.ts";
import type { InboxItem } from "../workspace/workspaceTypes.ts";
import { endTold, tell } from "./headerNotices.ts";

const UNDO_MS = 8_000;
/** How far a list may be scrolled while its first row still shows. */
const FIRST_ROW_IN_SIGHT = 24;
/** How long the row itself may stay in the list before the header says what happened to it. */
const ROW_LEAVES_WITHIN_MS = 1_000;
/** How long the list gets to show a row again whose notice was undone. */
const ROW_RETURNS_WITHIN_MS = 1_000;

/** What a notice needs to know of a row, whatever the list shows. */
export interface ListedRow {
  readonly id: string;
  /** The heading it stands under, in a list that has them. */
  readonly group?: string | undefined;
}

/** The list on screen, as it was when somebody did something to one of its rows. */
export interface ShownList {
  readonly name: string;
  /** Its rows from top to bottom, for the place of the one that left. */
  readonly rows: ReadonlyArray<ListedRow>;
}

interface NewRowNotice {
  /** The row as it was when it left the list. */
  readonly item: ListedRow;
  readonly name: string;
  /** What happened to it. */
  readonly text: string;
  /** How long it stays, when that is not as long as something can be undone. */
  readonly lastsMs?: number | undefined;
  /** The list it left. Without one the header of the page on screen says it. */
  readonly list: ShownList | undefined;
  /** Returns whether it went through. Without one the header never says it. */
  readonly undo?: (() => Promise<boolean>) | undefined;
  /** Tries again what did not work. */
  readonly tryAgain?: (() => Promise<void>) | undefined;
  /** Runs once it cannot be undone any more. */
  readonly onEnd?: (() => void) | undefined;
}

/**
 * What just happened to a row that left its list, shown in its place for as long as it can be
 * undone.
 */
export interface RowNotice extends NewRowNotice {
  readonly startedAt: number;
  readonly endsAt: number;
}

/** Where a row was in the list that it left. */
interface LeftPlace {
  readonly item: ListedRow;
  readonly rowsAbove: ReadonlyArray<ListedRow>;
  readonly rowsBelow: ReadonlyArray<ListedRow>;
}

let notices: ReadonlyArray<RowNotice> = [];
let shownListName: string | undefined;
let readListScroll = (): number => 0;
let shownItems: ReadonlyArray<ListedRow> = [];
/** The rows that are really in that list, so not the ones that only stay for their notice. */
let listedIds: ReadonlySet<string> = new Set();
const undoing = new WeakSet<RowNotice>();
/** The notices whose row was seen to leave the list. */
const hasLeft = new WeakSet<RowNotice>();
const listeners = new Set<() => void>();

function wordsId(notice: RowNotice): string {
  return `row-${notice.item.id}`;
}

function endNotice(notice: RowNotice): void {
  if (!notices.includes(notice)) return;
  notices = notices.filter((entry) => entry !== notice);
  endTold(wordsId(notice));
  notice.onEnd?.();
  for (const listener of listeners) listener();
}

/** Ends the notice in the place of a row, as what it says is no longer so. */
export function endRowNotice(itemId: string): void {
  const notice = notices.find(({ item }) => item.id === itemId);
  if (notice !== undefined) endNotice(notice);
}

/** Takes back what happened to a row. The notice stays until the row is there again. */
export async function undoRowNotice(notice: RowNotice): Promise<void> {
  if (notice.undo === undefined || undoing.has(notice)) return;
  undoing.add(notice);
  const isUndone = await notice.undo();
  if (!notices.includes(notice)) return;
  if (isUndone) {
    endTold(wordsId(notice));
    setTimeout(() => endNotice(notice), ROW_RETURNS_WITHIN_MS);
    return;
  }
  undoing.delete(notice);
  placeNotice(notice);
}

function isListed({ item, list }: RowNotice): boolean {
  return list !== undefined && list.name === shownListName && listedIds.has(item.id);
}

/** Whether the row itself is still there or there again, so that other words would contradict it. */
function hasOwnRow(notice: RowNotice): boolean {
  const isNew = Date.now() - notice.startedAt < ROW_LEAVES_WITHIN_MS;
  return isListed(notice) && (isNew || hasLeft.has(notice));
}

/** Ends a notice whose row came back by itself. A list that is behind only shows it for a moment. */
function settleIfBack(notice: RowNotice): void {
  if (!hasLeft.has(notice) || !isListed(notice)) return;
  setTimeout(() => {
    if (isListed(notice)) endNotice(notice);
  }, ROW_RETURNS_WITHIN_MS);
}

/** Has the header say a notice that has no place in the list it is about. */
function placeNotice(notice: RowNotice): void {
  if (notice.undo === undefined || !notices.includes(notice) || undoing.has(notice)) return;
  const hasPlaceInList = notice.list !== undefined && !isListed(notice);
  if (hasPlaceInList || hasOwnRow(notice)) {
    endTold(wordsId(notice));
    return;
  }
  tell(`${notice.name}: ${notice.text}`, {
    id: wordsId(notice),
    duration: Math.max(1, notice.endsAt - Date.now()),
    action: { label: "Undo", onAction: () => undoRowNotice(notice) },
  });
}

/** Who or what a row is about, without the word that it was a draft. */
export function readRowName(item: Pick<InboxItem, "sender">): string {
  return item.sender.replace(/^Draft · /, "");
}

/** Reads the list on screen before a row leaves it, or nothing when the row is not in it. */
export function readShownList(itemId: string): ShownList | undefined {
  if (shownListName === undefined || !shownItems.some(({ id }) => id === itemId)) return undefined;
  return { name: shownListName, rows: shownItems };
}

/** Lets the list with this name say how far down it is scrolled, but not what was found in it. */
export function useListScroll(
  listRef: RefObject<HTMLElement | null>,
  listKey: string | undefined,
): void {
  useEffect(() => {
    if (listKey === undefined) return;
    readListScroll = () => listRef.current?.scrollTop ?? 0;
    return () => {
      readListScroll = () => 0;
    };
  }, [listRef, listKey]);
}

/** Reads the list with this name when its first row is in sight, for a new row to stand there. */
export function readListFromTop(name: string): ShownList | undefined {
  const isTopInSight = shownListName === name && readListScroll() < FIRST_ROW_IN_SIGHT;
  return isTopInSight ? { name, rows: shownItems } : undefined;
}

/** Says in the place of a row what just happened to it, with a way to undo that if there is one. */
export function showRowNotice(notice: NewRowNotice): void {
  const startedAt = Date.now();
  const endsAt = startedAt + (notice.lastsMs ?? UNDO_MS);
  const shown = { ...notice, startedAt, endsAt };
  notices = [...notices.filter(({ item }) => item.id !== notice.item.id), shown];
  for (const listener of listeners) listener();
  placeNotice(shown);
  if (shown.list !== undefined) setTimeout(() => placeNotice(shown), ROW_LEAVES_WITHIN_MS);
  if (endsAt !== Infinity) setTimeout(() => endNotice(shown), endsAt - startedAt);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * The place among the rows of its group that has the most rows on the side where they were. A row
 * that moved meanwhile, such as a note somebody writes in, does not take the notice along.
 */
function findPlaceInGroup(
  rows: ReadonlyArray<ListedRow>,
  first: number,
  { item, rowsAbove, rowsBelow }: LeftPlace,
): number {
  const idsAbove = new Set(rowsAbove.map(({ id }) => id));
  const idsBelow = new Set(rowsBelow.map(({ id }) => id));
  let place = first;
  let misplaced = 0;
  let fewestMisplaced = 0;
  for (const [index, row] of rows.entries()) {
    if (row.group !== item.group) continue;
    if (idsAbove.has(row.id)) misplaced -= 1;
    if (idsBelow.has(row.id)) misplaced += 1;
    if (misplaced > fewestMisplaced) continue;
    fewestMisplaced = misplaced;
    place = index + 1;
  }
  return place;
}

/** A row that was never in the list is new, so it stands on top. */
function findPlace(rows: ReadonlyArray<ListedRow>, { item, list }: RowNotice): number {
  const left = list?.rows ?? [];
  const leftIndex = left.findIndex(({ id }) => id === item.id);
  if (leftIndex < 0) return 0;
  const rowsAbove = left.slice(0, leftIndex);
  const rowsBelow = left.slice(leftIndex + 1);
  const firstInGroup = rows.findIndex(({ group }) => group === item.group);
  if (firstInGroup >= 0)
    return findPlaceInGroup(rows, firstInGroup, { item, rowsAbove, rowsBelow });
  const groupsBelow = new Set(rowsBelow.map(({ group }) => group));
  const next = rows.findIndex((row) => groupsBelow.has(row.group));
  return next < 0 ? rows.length : next;
}

/** A list only gets back rows that left it, so they are of the kind it shows. */
function addLeftRows<Row extends ListedRow>(
  items: ReadonlyArray<Row>,
  left: ReadonlyArray<RowNotice>,
): ReadonlyArray<Row> {
  return left.reduce((rows, notice) => {
    return rows.toSpliced(findPlace(rows, notice), 0, notice.item as Row);
  }, items);
}

/** Whether a row that just left this list can still be brought back there. */
export function useHasLeftRows(listName: string): boolean {
  return useSyncExternalStore(subscribe, () => notices.some(({ list }) => list?.name === listName));
}

/** The rows of a list with the ones that just left it still in their place, and what they say. */
export function useRowNotices<Row extends ListedRow>(listName: string, items: ReadonlyArray<Row>) {
  const all = useSyncExternalStore(subscribe, () => notices);
  useEffect(() => {
    shownListName = listName;
    return () => {
      shownListName = undefined;
    };
  }, [listName]);
  const shown = useMemo(() => {
    const listed = new Set(items.map(({ id }) => id));
    const left = all.filter(
      (notice) => notice.list?.name === listName && !listed.has(notice.item.id),
    );
    return {
      listed,
      rows: orderForDisplay(addLeftRows(items, left)),
      noticeById: new Map(left.map((notice) => [notice.item.id, notice])),
    };
  }, [all, items, listName]);
  useEffect(() => {
    shownItems = shown.rows;
    listedIds = shown.listed;
    const left = [...shown.noticeById.values()];
    for (const notice of left) {
      hasLeft.add(notice);
      placeNotice(notice);
    }
    notices.forEach(settleIfBack);
  }, [shown]);
  return shown;
}
