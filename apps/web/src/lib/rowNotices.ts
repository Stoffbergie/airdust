// @effect-diagnostics globalDate:off globalTimers:off
import { toast } from "@ui-sdk/react/toast";
import { useEffect, useMemo, useSyncExternalStore } from "react";

import type { InboxItem } from "./workspaceTypes.ts";

const UNDO_MS = 8_000;

/** The list on screen, as it was when somebody did something to one of its rows. */
export interface ShownList {
  readonly name: string;
  /** Its groups from top to bottom, for a row that was the only one in its group. */
  readonly groups: ReadonlyArray<string>;
}

interface NewRowNotice {
  /** The row as it was when it left the list. */
  readonly item: InboxItem;
  /** What happened to it, unless it goes out at `sendsAt`. */
  readonly text: string;
  readonly sendsAt?: number | undefined;
  /** The list it left. In any other place it is a line along the bottom of the window. */
  readonly list: ShownList | undefined;
  readonly undo: () => Promise<void>;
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
let shownItems: ReadonlyArray<InboxItem> = [];
const listeners = new Set<() => void>();

function lineId(notice: RowNotice): string {
  return `row-${notice.item.id}`;
}

function endNotice(notice: RowNotice): void {
  if (!notices.includes(notice)) return;
  notices = notices.filter((entry) => entry !== notice);
  toast.dismiss(lineId(notice));
  for (const listener of listeners) listener();
}

/** Takes back what happened to a row. The notice stays until the row is there again. */
export async function undoRowNotice(notice: RowNotice): Promise<void> {
  await notice.undo();
  endNotice(notice);
}

function placeNotice(notice: RowNotice): void {
  if (notice.list !== undefined && notice.list.name === shownListName) {
    toast.dismiss(lineId(notice));
    return;
  }
  toast(`${readRowName(notice.item)}: ${notice.text}`, {
    id: lineId(notice),
    duration: Math.max(1, notice.endsAt - Date.now()),
    action: { label: "Undo", onAction: () => undoRowNotice(notice) },
  });
}

/** Who or what a row is about, without the word that it was a draft. */
export function readRowName(item: InboxItem): string {
  return item.sender.replace(/^Draft · /, "");
}

/** Reads which list is on screen, before a row leaves it. */
export function readShownList(): ShownList | undefined {
  if (shownListName === undefined) return undefined;
  return { name: shownListName, groups: [...new Set(shownItems.map(({ group }) => group))] };
}

/** Says in the place of a row what just happened to it, with a way to undo that. */
export function showRowNotice(notice: NewRowNotice): void {
  const endsAt = notice.sendsAt ?? Date.now() + UNDO_MS;
  const shown = { ...notice, endsAt };
  notices = [...notices.filter(({ item }) => item.id !== notice.item.id), shown];
  for (const listener of listeners) listener();
  placeNotice(shown);
  setTimeout(() => endNotice(shown), Math.max(0, endsAt - Date.now()));
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function showList(listName: string | undefined): void {
  shownListName = listName;
  for (const notice of notices) placeNotice(notice);
}

function findPlace(rows: ReadonlyArray<InboxItem>, { item, list }: RowNotice): number {
  const isInGroup = (row: InboxItem) => row.group === item.group;
  const lastInGroup = rows.findLastIndex(isInGroup);
  if (lastInGroup >= 0) {
    const older = rows.findIndex((row) => isInGroup(row) && row.arrivedAt <= item.arrivedAt);
    return older < 0 ? lastInGroup + 1 : older;
  }
  const groups = list?.groups ?? [];
  const groupsBelow = new Set(groups.slice(groups.indexOf(item.group) + 1));
  const below = rows.findIndex((row) => groupsBelow.has(row.group));
  return below < 0 ? rows.length : below;
}

function addLeftRows(
  items: ReadonlyArray<InboxItem>,
  left: ReadonlyArray<RowNotice>,
): ReadonlyArray<InboxItem> {
  return left.reduce((rows, notice) => {
    return rows.toSpliced(findPlace(rows, notice), 0, notice.item);
  }, items);
}

/** The rows of a list with the ones that just left it still in their place, and what they say. */
export function useRowNotices(listName: string, items: ReadonlyArray<InboxItem>) {
  const all = useSyncExternalStore(subscribe, () => notices);
  useEffect(() => {
    showList(listName);
    return () => showList(undefined);
  }, [listName]);
  const shown = useMemo(() => {
    const listed = new Set(items.map(({ id }) => id));
    const left = all.filter(
      (notice) => notice.list?.name === listName && !listed.has(notice.item.id),
    );
    return {
      rows: addLeftRows(items, left),
      noticeById: new Map(left.map((notice) => [notice.item.id, notice])),
    };
  }, [all, items, listName]);
  useEffect(() => {
    shownItems = shown.rows;
  }, [shown]);
  return shown;
}
