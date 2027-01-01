import type { DatabaseSync } from "node:sqlite";

import type { ChatSourceId, InboxItemView } from "@airdust/contracts";

import { sqlAll } from "../../../store/queryRows.ts";
import { isOwnDirectMessage } from "../../chat/store/list/chatWithSelf.ts";
import {
  mergeFoundCopies,
  readRepeatedChats,
  REPEATED_CHATS_SQL,
} from "../../chat/store/list/repeatedChats.ts";
import {
  createEntryNaming,
  leaveOutOlderCopies,
  readSettledCopies,
} from "../../chat/store/list/settledCopies.ts";
import { queryInboxItems } from "../../inbox/store/InboxQueries.ts";
import { readSearchShelf } from "../../search/searchShelf.ts";
import { filterAccounts, formatLocalIso } from "./ScopedItem.ts";
import { type Page, type PageOf, takePage } from "./scopedPages.ts";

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
 * Finds the chats that show under another account, as in the app, so not one with an unsent
 * message. A connection that may not read that other account still gets them.
 */
export function listRepeatedChatIds(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
): Array<string> {
  const leftOut = new Set(
    sqlAll<{ readonly id: string }>(db, REPEATED_CHATS_SQL).map(({ id }) => id),
  );
  const repeatedChats = [...readRepeatedChats(db)].filter(([id]) => leftOut.has(id));
  const shown = queryIncludedChatIds(
    db,
    accountIds,
    repeatedChats.flatMap(([, twinIds]) => twinIds),
  );
  return repeatedChats
    .filter(([, twinIds]) => twinIds.some((twinId) => shown.has(twinId)))
    .map(([id]) => id);
}

/** Leaves out the other copies of a chat, and keeps everything else in its place. */
export function leaveOutCopies<Item extends { readonly id: string }>(
  db: DatabaseSync,
  items: ReadonlyArray<Item>,
  readChatId: (item: Item) => string | null | undefined,
): Array<Item> {
  const once = new Set(mergeFoundCopies(items, readRepeatedChats(db), readChatId));
  return items.filter((item) => once.has(item));
}

/** Lists what is open in the inbox, a chat of two accounts once and only when it is open in both. */
export function listScopedInbox(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  page: Page,
): PageOf<InboxItemView> {
  const limit = Number.MAX_SAFE_INTEGER;
  const repeatedChats = readRepeatedChats(db);
  const nameEntry = createEntryNaming(repeatedChats);
  const settledCopies = readSettledCopies(db, repeatedChats);
  const items = queryInboxItems(db, { accountIds, skipHiddenChats: true, limit }).filter(
    (item) => !settledCopies.has(nameEntry(item)),
  );
  const newest = leaveOutOlderCopies(items, repeatedChats, (item) => item);
  return takePage(
    leaveOutCopies(db, newest, ({ channelId }) => channelId),
    page,
  );
}

/**
 * Finds the copies of chats to leave out, so that of each chat the one is left that a connection
 * may write in, if there is one.
 */
function listCopiesToLeaveOut(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  writableIds: ReadonlyArray<string>,
): ReadonlyArray<string> {
  const repeatedChats = readRepeatedChats(db);
  const isWritable = (chatId: string) => writableIds.some((id) => chatId.startsWith(`${id}:`));
  return listRepeatedChatIds(db, accountIds).flatMap((id) => {
    const twinIds = repeatedChats.get(id) ?? [];
    return isWritable(id) && !twinIds.some(isWritable) ? twinIds : [id];
  });
}

/** Which chats to list, and how many. */
export interface ChatPage extends Page {
  /** Only those with this folded name, and the chat with oneself when one's own name starts so. */
  readonly called?: string | undefined;
}

/** Finds the chats with a folded name, also as the start of `Kai Jansen (you)`. */
function findChatIdsCalled(db: DatabaseSync, name: string): ReadonlyArray<string> {
  return readSearchShelf(db)
    .chats.filter(
      (chat) =>
        chat.name === name || (chat.name.startsWith(`${name} `) && chat.name.endsWith(" you")),
    )
    .map(({ id }) => id);
}

/** Lists channels and direct messages in the allowed chat accounts, most recent first. */
export function listScopedChats(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  { writableIds, page }: { readonly writableIds: ReadonlyArray<string>; readonly page: ChatPage },
): PageOf<Record<string, unknown>> {
  const calledIds = page.called === undefined ? undefined : findChatIdsCalled(db, page.called);
  if (calledIds?.length === 0) return { items: [], nextOffset: undefined };
  const accounts = filterAccounts(accountIds);
  const chats = sqlAll<{
    readonly id: string;
    readonly account_id: string;
    readonly source: ChatSourceId;
    readonly kind: string;
    /** Whose direct message it is, as the account knows them. */
    readonly peer: string | null;
    readonly name: string;
    readonly workspace_name: string;
    readonly unread_count: number;
    readonly last_at: number | null;
  }>(
    db,
    `SELECT id, account_id, source, kind, name, workspace_name, unread_count,
            (SELECT lower(e.value_norm) FROM identity_endpoints e
             WHERE e.dm_id = containers.id AND e.account_id = containers.account_id
               AND containers.kind = 'dm') AS peer,
            (SELECT MAX(i.created_at) FROM items i WHERE i.container_id = containers.id) AS last_at
     FROM containers WHERE ${accounts.sql} AND kind IN ('channel', 'dm') AND is_included = 1
       ${calledIds === undefined ? "" : "AND id IN (SELECT value FROM json_each(?))"}
       AND id NOT IN (SELECT value FROM json_each(?))
     ORDER BY last_at DESC`,
    ...accounts.ids,
    ...(calledIds === undefined ? [] : [JSON.stringify(calledIds)]),
    JSON.stringify(listCopiesToLeaveOut(db, accountIds, writableIds)),
  ).map((row) => ({
    id: row.id,
    accountId: row.account_id,
    kind: row.kind === "dm" ? "direct message" : "channel",
    name: row.name,
    isWithSelf: isOwnDirectMessage(row) || undefined,
    workspace: row.workspace_name || undefined,
    unread: row.unread_count,
    lastMessageAt: row.last_at === null ? undefined : formatLocalIso(row.last_at),
  }));
  return takePage(chats, page);
}
