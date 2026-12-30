// @effect-diagnostics globalDate:off globalTimers:off
import { toast } from "@ui-sdk/react/toast";
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";

import { orderForDisplay } from "./inboxItems.ts";
import type { InboxItem } from "./workspaceTypes.ts";

const UNDO_MS = 8_000;
/** How much of a row has to show for its Undo to be of use. */
const SEEN_PART = 0.9;
/** How long the row of a notice gets to come into view before a line takes its place. */
const ROW_APPEARS_WITHIN_MS = 150;
/** How long the row itself may stay in the list before a line says what happened to it. */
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
  /** What happened to it, unless it goes out at `sendsAt`. */
  readonly text: string;
  readonly sendsAt?: number | undefined;
  /** The queued message it is about, if any. */
  readonly outboxId?: string | undefined;
  /** The list it left. In any other place it is a line along the bottom of the window. */
  readonly list: ShownList | undefined;
  /** Returns whether it went through. */
  readonly undo: () => Promise<boolean>;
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
let shownItems: ReadonlyArray<ListedRow> = [];
/** The rows that are really in that list, so not the ones that only stay for their notice. */
let listedIds: ReadonlySet<string> = new Set();
/** The notices that need no line, as their row is on screen. */
const inView = new Set<RowNotice>();
const undoing = new WeakSet<RowNotice>();
/** The notices whose row was seen to leave the list. */
const hasLeft = new WeakSet<RowNotice>();
const listeners = new Set<() => void>();

function lineId(notice: RowNotice): string {
  return `row-${notice.item.id}`;
}

function endNotice(notice: RowNotice): void {
  if (!notices.includes(notice)) return;
  notices = notices.filter((entry) => entry !== notice);
  toast.dismiss(lineId(notice));
  notice.onEnd?.();
  for (const listener of listeners) listener();
}

/** Ends the notice about a queued message that was taken back or sent in another place. */
export function endQueuedNotice(outboxId: string): void {
  const notice = notices.find((entry) => entry.outboxId === outboxId);
  if (notice !== undefined) endNotice(notice);
}

/** Takes back what happened to a row. The notice stays until the row is there again. */
export async function undoRowNotice(notice: RowNotice): Promise<void> {
  if (undoing.has(notice)) return;
  undoing.add(notice);
  const isUndone = await notice.undo();
  if (!notices.includes(notice)) return;
  if (isUndone) {
    toast.dismiss(lineId(notice));
    setTimeout(() => endNotice(notice), ROW_RETURNS_WITHIN_MS);
    return;
  }
  undoing.delete(notice);
  placeNotice(notice);
}

/** Places notices once their rows had the time to come into view. */
function placeSoon(moved: ReadonlyArray<RowNotice>): void {
  if (moved.length === 0) return;
  setTimeout(() => moved.forEach(placeNotice), ROW_APPEARS_WITHIN_MS);
}

function isListed({ item, list }: RowNotice): boolean {
  return list !== undefined && list.name === shownListName && listedIds.has(item.id);
}

/** Whether the row itself is still there or there again, so that a line would contradict it. */
function hasOwnRow(notice: RowNotice): boolean {
  const isNew = Date.now() - notice.startedAt < ROW_LEAVES_WITHIN_MS;
  return isListed(notice) && (isNew || hasLeft.has(notice));
}

/**
 * Ends a notice whose row came back by itself. A list that is behind only shows it for a moment.
 * One about a message still to go out becomes a line, as that can still be undone.
 */
function settleIfBack(notice: RowNotice): void {
  if (!hasLeft.has(notice) || !isListed(notice)) return;
  setTimeout(() => {
    if (!isListed(notice)) return;
    if (notice.sendsAt === undefined) {
      endNotice(notice);
      return;
    }
    hasLeft.delete(notice);
    placeNotice(notice);
  }, ROW_RETURNS_WITHIN_MS);
}

/**
 * Shows a notice as a line along the bottom of the window for as long as its row is not in view. It
 * waits with that for a moment while the list on screen still has the row itself.
 */
function placeNotice(notice: RowNotice): void {
  if (!notices.includes(notice) || undoing.has(notice)) return;
  if (inView.has(notice) || hasOwnRow(notice)) {
    toast.dismiss(lineId(notice));
    return;
  }
  toast(`${notice.name}: ${notice.text}`, {
    id: lineId(notice),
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

/** Follows whether the row of a notice can be seen, for the element that is the row. */
export function useNoticeInView(notice: RowNotice) {
  const rowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = rowRef.current;
    if (row === null) return undefined;
    const observer = new IntersectionObserver(
      (entries) => {
        const shownPart = entries.at(-1)?.intersectionRatio ?? 0;
        if (shownPart >= SEEN_PART) inView.add(notice);
        else inView.delete(notice);
        placeNotice(notice);
      },
      { threshold: SEEN_PART },
    );
    observer.observe(row);
    return () => {
      observer.disconnect();
      inView.delete(notice);
      placeSoon([notice]);
    };
  }, [notice]);
  return rowRef;
}

/** Says in the place of a row what just happened to it, with a way to undo that. */
export function showRowNotice(notice: NewRowNotice): void {
  const startedAt = Date.now();
  const endsAt = notice.sendsAt ?? startedAt + UNDO_MS;
  const shown = { ...notice, startedAt, endsAt };
  notices = [...notices.filter(({ item }) => item.id !== notice.item.id), shown];
  for (const listener of listeners) listener();
  const isListed = notice.list !== undefined && notice.list.name === shownListName;
  setTimeout(() => placeNotice(shown), isListed ? ROW_APPEARS_WITHIN_MS : 0);
  setTimeout(() => placeNotice(shown), ROW_LEAVES_WITHIN_MS);
  setTimeout(() => endNotice(shown), Math.max(0, endsAt - startedAt));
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

function findPlace(rows: ReadonlyArray<ListedRow>, { item, list }: RowNotice): number {
  const left = list?.rows ?? [];
  const leftIndex = left.findIndex(({ id }) => id === item.id);
  const rowsAbove = left.slice(0, Math.max(0, leftIndex));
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

/** The rows of a list with the ones that just left it still in their place, and what they say. */
export function useRowNotices<Row extends ListedRow>(listName: string, items: ReadonlyArray<Row>) {
  const all = useSyncExternalStore(subscribe, () => notices);
  useEffect(() => {
    shownListName = listName;
    return () => {
      shownListName = undefined;
      placeSoon(notices.filter(({ list }) => list?.name === listName));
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
    for (const notice of left) hasLeft.add(notice);
    notices.forEach(settleIfBack);
    placeSoon(left);
  }, [shown]);
  return shown;
}
