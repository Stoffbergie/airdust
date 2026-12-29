import type { DatabaseSync } from "node:sqlite";

import { sqlAll } from "./queryRows.ts";
import { type CopiedItem, createCopyNaming, type RepeatedChats } from "./repeatedChats.ts";

type NameEntry = (item: CopiedItem & { readonly arrivedAt: number }) => string;

/** Names an entry by its chat and message, as copies of a message came in at the same moment. */
export function createEntryNaming(repeatedChats: RepeatedChats): NameEntry {
  const nameCopy = createCopyNaming(repeatedChats);
  return (item) => `${nameCopy(item)} ${String(item.arrivedAt)}`;
}

/** Names the entries that were dealt with under one of the accounts a chat is in. */
export function readSettledCopies(
  db: DatabaseSync,
  repeatedChats: RepeatedChats,
): ReadonlySet<string> {
  const rows = sqlAll<{
    readonly id: string;
    readonly channelId: string;
    readonly arrivedAt: number;
  }>(
    db,
    `SELECT id, channel_id AS channelId, arrived_at AS arrivedAt FROM inbox_items
     WHERE state <> 'open' AND channel_id IN (SELECT value FROM json_each(?))`,
    JSON.stringify([...repeatedChats].flatMap(([id, twinIds]) => [id, ...twinIds])),
  );
  return new Set(rows.map(createEntryNaming(repeatedChats)));
}
