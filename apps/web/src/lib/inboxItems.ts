import type { InboxItem } from "./workspaceTypes.ts";

/** Whether an item has been settled, archived or snoozed, so it can be moved back to the inbox. */
export function isPutAway(item: InboxItem): boolean {
  return item.triageState !== undefined && item.triageState !== "open";
}

/** Whether two versions of an item look the same, so a long list redraws only the rows that changed. */
export function isSameItem(a: InboxItem, b: InboxItem): boolean {
  if (a === b) return true;
  const keys = Object.keys(a) as Array<keyof InboxItem>;
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
}
