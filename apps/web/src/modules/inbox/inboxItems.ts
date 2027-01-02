// @effect-diagnostics globalDate:off
import type { InboxItem } from "../../workspace/workspaceTypes.ts";

/** Whether an item has been settled, archived or snoozed, so it can be moved back to the inbox. */
export function isPutAway(item: InboxItem): boolean {
  return item.triageState !== undefined && item.triageState !== "open";
}

/** The heading of what is flagged, which stands above everything else among the chats. */
export const FLAGGED_GROUP = "Flagged";

/** Whether an item is a flagged chat, which is never put away until its flag is taken off. */
export function isFlaggedChat({ kind, flagged }: InboxItem): boolean {
  return kind === "channel" && flagged;
}

/**
 * Whether an item stands among the flagged ones, where settling it leaves it in its place. Every
 * flagged chat does, also where another list shows it.
 */
export function isKeptByFlag(item: InboxItem): boolean {
  if (item.kind === "channel") return item.flagged;
  const canStay = item.kind === "mail" || item.kind === "calendar";
  return canStay && item.group === FLAGGED_GROUP && item.triageState !== "snoozed";
}

/** How an item can change places: settled, moved back to New, or not at all while its flag keeps it. */
export function readPlaceChange(item: InboxItem): "settle" | "restore" | undefined {
  if (!isPutAway(item)) return "settle";
  return isKeptByFlag(item) ? undefined : "restore";
}

/** Whether a chat is settled and can still leave the list for good. */
export function canArchiveSettled({ kind, triageState }: InboxItem): boolean {
  return kind === "channel" && triageState === "settled";
}

/** Whether a chat is out of the list until somebody writes in it, which its flag would prevent. */
export function isArchivedAway({ kind, flagged, triageState }: InboxItem): boolean {
  return kind === "channel" && triageState === "archived" && !flagged;
}

/** Whether an item is settled while its flag keeps it in its place. */
export function isSettledInFlagged(item: InboxItem): boolean {
  return isPutAway(item) && isKeptByFlag(item);
}

/** Whether a row comes straight from an Apple Mail folder, so Airdust cannot triage it. */
export function isFolderRow(item: InboxItem): boolean {
  return item.id.startsWith("folder-row-");
}

/** Whether two versions of an item look the same, so a long list redraws only the rows that changed. */
export function isSameItem(a: InboxItem, b: InboxItem): boolean {
  if (a === b) return true;
  const keys = Object.keys(a) as Array<keyof InboxItem>;
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
}

const LEADING_GROUPS = [FLAGGED_GROUP, "New", "Reminders", "Earlier today", "Today", "Yesterday"];

/** Orders items the way the list shows them, group by group, so "next" always means the row below. */
export function orderForDisplay<Row extends { readonly group?: string | undefined }>(
  items: ReadonlyArray<Row>,
): ReadonlyArray<Row> {
  const groups = new Map<string | undefined, Array<Row>>(
    LEADING_GROUPS.map((group) => [group, []]),
  );
  for (const item of items) {
    const group = groups.get(item.group);
    if (group === undefined) groups.set(item.group, [item]);
    else group.push(item);
  }
  return [...groups.values()].flat();
}

/** Month on the calendar icon of an invite. */
export function formatMonthLabel(eventStartAt: number | undefined): string | undefined {
  if (eventStartAt === undefined) return undefined;
  return new Date(eventStartAt).toLocaleString("en-US", { month: "short" }).toUpperCase();
}

/** When the message was written that a chat row leads to. A reaction comes later than that. */
export function readLinkedMessageAt(item: InboxItem): number {
  return item.reactedMessageAt ?? item.arrivedAt;
}

/** When the message came that a row is for, also while the row shows an answer to it. */
export function readMessageArrival(item: InboxItem): number {
  return item.answeredArrivedAt ?? item.arrivedAt;
}
