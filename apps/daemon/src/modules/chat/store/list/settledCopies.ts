import type { DatabaseSync } from "node:sqlite";

import { sqlAll } from "../../../../store/queryRows.ts";
import { type CopiedItem, createCopyNaming, type RepeatedChats } from "./repeatedChats.ts";

type DatedItem = CopiedItem & { readonly arrivedAt: number };
type NameEntry = (item: DatedItem) => string;

/** Names an entry by its chat and message, as copies of a message came in at the same moment. */
export function createEntryNaming(repeatedChats: RepeatedChats): NameEntry {
  const nameCopy = createCopyNaming(repeatedChats);
  return (item) => `${nameCopy(item)} ${String(item.arrivedAt)}`;
}

/** Tells how entries were dealt with under one of the accounts a chat is in, by their name. */
export function readSettledCopies(
  db: DatabaseSync,
  repeatedChats: RepeatedChats,
): ReadonlyMap<string, string> {
  const nameEntry = createEntryNaming(repeatedChats);
  const rows = sqlAll<{
    readonly id: string;
    readonly channelId: string;
    readonly arrivedAt: number;
    readonly state: string;
  }>(
    db,
    `SELECT id, channel_id AS channelId, arrived_at AS arrivedAt, state FROM inbox_items
     WHERE state <> 'open' AND channel_id IN (SELECT value FROM json_each(?))`,
    JSON.stringify([...repeatedChats].flatMap(([id, twinIds]) => [id, ...twinIds])),
  );
  return new Map(rows.map((row) => [nameEntry(row), row.state]));
}

/** Leaves out the copies of an entry that has something newer under another account. */
export function leaveOutOlderCopies<Item>(
  items: ReadonlyArray<Item>,
  repeatedChats: RepeatedChats,
  readEntry: (item: Item) => DatedItem,
): ReadonlyArray<Item> {
  const nameCopy = createCopyNaming(repeatedChats);
  const newestAt = new Map<string, number>();
  for (const entry of items.map(readEntry)) {
    const name = nameCopy(entry);
    newestAt.set(name, Math.max(entry.arrivedAt, newestAt.get(name) ?? 0));
  }
  return items.filter((item) => {
    const entry = readEntry(item);
    return newestAt.get(nameCopy(entry)) === entry.arrivedAt;
  });
}
