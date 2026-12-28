import type { DatabaseSync } from "node:sqlite";

import { sqlAll } from "./queryRows.ts";
import { readRepeatedChats } from "./repeatedChats.ts";
import { filterAccounts, formatLocalIso } from "./ScopedItem.ts";

/** Picks the chats that are in the allowed accounts and that the owner has not hidden. */
export function queryIncludedChatIds(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  chatIds: ReadonlyArray<string>,
): Set<string> {
  const accounts = filterAccounts(accountIds);
  const rows = sqlAll<{ readonly id: string }>(
    db,
    `SELECT id FROM containers
     WHERE id IN (SELECT value FROM json_each(?)) AND +${accounts.sql}
       AND kind IN ('channel', 'dm') AND is_included = 1`,
    JSON.stringify(chatIds),
    ...accounts.ids,
  );
  return new Set(rows.map((row) => row.id));
}

/**
 * Finds the chats that show under another account, as in the app. A connection that may not read
 * that other account still gets them.
 */
export function listRepeatedChatIds(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
): Array<string> {
  const repeatedChats = [...readRepeatedChats(db)];
  const shown = queryIncludedChatIds(
    db,
    accountIds,
    repeatedChats.flatMap(([, twinIds]) => twinIds),
  );
  return repeatedChats
    .filter(([, twinIds]) => twinIds.some((twinId) => shown.has(twinId)))
    .map(([id]) => id);
}

/** Lists channels and direct messages in the allowed chat accounts, most recent first. */
export function listScopedChats(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
): Array<Record<string, unknown>> {
  const accounts = filterAccounts(accountIds);
  return sqlAll<{
    readonly id: string;
    readonly account_id: string;
    readonly kind: string;
    readonly name: string;
    readonly workspace_name: string;
    readonly unread_count: number;
    readonly last_at: number | null;
  }>(
    db,
    `SELECT id, account_id, kind, name, workspace_name, unread_count,
            (SELECT MAX(i.created_at) FROM items i WHERE i.container_id = containers.id) AS last_at
     FROM containers WHERE ${accounts.sql} AND kind IN ('channel', 'dm') AND is_included = 1
       AND id NOT IN (SELECT value FROM json_each(?))
     ORDER BY last_at DESC`,
    ...accounts.ids,
    JSON.stringify(listRepeatedChatIds(db, accountIds)),
  ).map((row) => ({
    id: row.id,
    accountId: row.account_id,
    kind: row.kind === "dm" ? "direct message" : "channel",
    name: row.name,
    workspace: row.workspace_name || undefined,
    unread: row.unread_count,
    lastMessageAt: row.last_at === null ? undefined : formatLocalIso(row.last_at),
  }));
}
