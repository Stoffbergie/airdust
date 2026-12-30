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
  /** The list it left. In any other place it is a line along the bottom of the window. */
  readonly list: ShownList | undefined;
  /** Returns whether it went through. */
  readonly undo: () => Promise<boolean>;
}

/**
 * What just happened to a row that left its list, shown in its place for as long as it can be
 * undone.
 */
export interface RowNotice extends NewRowNotice {
  readonly endsAt: number;
}

let notices: ReadonlyArray<RowNotice> = [];
let shownListName: string | undefined;
let shownItems: ReadonlyArray<ListedRow> = [];
/** The notices that need no line, as their row is on screen. */
const inView = new Set<RowNotice>();
const undoing = new Set<RowNotice>();
const listeners = new Set<() => void>();

function lineId(notice: RowNotice): string {
  return `row-${notice.item.id}`;
}

function endNotice(notice: RowNotice): void {
  if (!notices.includes(notice)) return;
  notices = notices.filter((entry) => entry !== notice);
  undoing.delete(notice);
  toast.dismiss(lineId(notice));
  for (const listener of listeners) listener();
}

/** Takes back what happened to a row. The notice stays until the row is there again. */
export async function undoRowNotice(notice: RowNotice): Promise<void> {
  if (undoing.has(notice)) return;
  undoing.add(notice);
  if (await notice.undo()) {
    toast.dismiss(lineId(notice));
    setTimeout(() => endNotice(notice), ROW_RETURNS_WITHIN_MS);
    return;
  }
  undoing.delete(notice);
  placeNotice(notice);
}

/** Shows a notice as a line along the bottom of the window for as long as its row is not in view. */
function placeNotice(notice: RowNotice): void {
  if (!notices.includes(notice) || undoing.has(notice)) return;
  if (inView.has(notice)) {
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
export function readRowName(item: InboxItem): string {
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
      setTimeout(() => placeNotice(notice), ROW_APPEARS_WITHIN_MS);
    };
  }, [notice]);
  return rowRef;
}

/** Says in the place of a row what just happened to it, with a way to undo that. */
export function showRowNotice(notice: NewRowNotice): void {
  const endsAt = notice.sendsAt ?? Date.now() + UNDO_MS;
  const shown = { ...notice, endsAt };
  notices = [...notices.filter(({ item }) => item.id !== notice.item.id), shown];
  for (const listener of listeners) listener();
  const isListed = notice.list !== undefined && notice.list.name === shownListName;
  setTimeout(() => placeNotice(shown), isListed ? ROW_APPEARS_WITHIN_MS : 0);
  setTimeout(() => endNotice(shown), Math.max(0, endsAt - Date.now()));
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function findPlace(rows: ReadonlyArray<ListedRow>, { item, list }: RowNotice): number {
  const isInGroup = (row: ListedRow) => row.group === item.group;
  const left = list?.rows ?? [];
  const rowsBelow = left.slice(left.findIndex(({ id }) => id === item.id) + 1);
  const lastInGroup = rows.findLastIndex(isInGroup);
  if (lastInGroup >= 0) {
    const idsBelow = new Set(rowsBelow.map(({ id }) => id));
    const next = rows.findIndex((row) => isInGroup(row) && idsBelow.has(row.id));
    return next < 0 ? lastInGroup + 1 : next;
  }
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
    };
  }, [listName]);
  const shown = useMemo(() => {
    const listed = new Set(items.map(({ id }) => id));
    const left = all.filter(
      (notice) => notice.list?.name === listName && !listed.has(notice.item.id),
    );
    return {
      rows: orderForDisplay(addLeftRows(items, left)),
      noticeById: new Map(left.map((notice) => [notice.item.id, notice])),
    };
  }, [all, items, listName]);
  useEffect(() => {
    shownItems = shown.rows;
  }, [shown]);
  return shown;
}
