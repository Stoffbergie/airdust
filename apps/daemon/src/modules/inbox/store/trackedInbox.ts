import type { DatabaseSync } from "node:sqlite";

import type { InboxItemView } from "@airdust/contracts";

import { sqlAll } from "../../../store/queryRows.ts";
import type { ChangesByTable, ListRow, TrackedList } from "../../../store/trackedList.ts";
import { CHAT_INBOX_PREFIX } from "../../chat/store/list/chatsWithoutRow.ts";
import {
  findUnreadOnceSettled,
  readNewestArrivals,
} from "../../chat/store/list/settledChatRows.ts";
import { readSettledChats } from "../../chat/store/list/SettledChatsQuery.ts";
import {
  CHAT_LIST_TABLES,
  findChatsOfPresence,
  findTouchedChats,
} from "../../chat/store/list/trackedChatLists.ts";
import type { ChatClock } from "../../chat/store/messages/chatTimeLabels.ts";
import { describeAllPresence } from "../../presence/store/peoplePresence.ts";
import {
  KINDS_DATED_BY_ARRIVAL,
  listNewestItems,
  type PlacedInboxItem,
  readInboxIds,
  readInboxRows,
} from "./InboxQueries.ts";
import { readKeptByFlag } from "./keptByFlag.ts";

const INBOX_TABLES = [...CHAT_LIST_TABLES, "local_triage_intent"] as const;

/** Finds the inbox rows that changes can have touched, also through their message or chat. */
function findTouchedRows(
  db: DatabaseSync,
  changes: ChangesByTable,
): ReadonlyArray<string> | undefined {
  const chatIds = findTouchedChats(db, changes);
  if (chatIds === undefined) return undefined;
  const { items, inbox_items: inboxItems, local_triage_intent: triage } = changes;
  const related = sqlAll<ListRow>(
    db,
    `SELECT id FROM inbox_items WHERE target_id IN (SELECT value FROM json_each(?))
     UNION SELECT id FROM inbox_items WHERE channel_id IN (SELECT value FROM json_each(?))`,
    JSON.stringify(items?.ids ?? []),
    JSON.stringify(chatIds),
  );
  const relatedIds = related.map(({ id }) => id);
  return [...new Set([...(inboxItems?.ids ?? []), ...(triage?.ids ?? []), ...relatedIds])];
}

/** Finds the inbox rows of the one-to-one chats with people whose state changed. */
function findRowsOfPresence(db: DatabaseSync, before: string): ReadonlyArray<string> {
  return sqlAll<ListRow>(
    db,
    `SELECT id FROM inbox_items WHERE channel_id IN (SELECT value FROM json_each(?))`,
    JSON.stringify(findChatsOfPresence(db, before)),
  ).map(({ id }) => id);
}

/** Adds where chats go once they are settled and whether they are unread there, if not as usual. */
function addSettledPlace(
  db: DatabaseSync,
  rows: ReadonlyArray<PlacedInboxItem>,
): Array<PlacedInboxItem> {
  const rowIds = rows.map(({ id }) => id);
  const arrivals = readNewestArrivals(db, rowIds);
  const unreadIds = findUnreadOnceSettled(db, rowIds);
  return rows.map((row) => {
    const settlesAt = arrivals.get(row.id);
    const staysUnread = unreadIds.has(row.id);
    if (settlesAt === undefined && !staysUnread) return row;
    return {
      ...row,
      item: {
        ...row.item,
        ...(settlesAt !== undefined && { settlesAt }),
        ...(staysUnread && { staysUnread }),
      },
    };
  });
}

/** Tells how to read the inbox of some accounts, all of it or only what changed. */
export function trackInboxItems(
  db: DatabaseSync,
  options: {
    readonly accountIds: ReadonlyArray<string>;
    readonly liveNowMs: number | undefined;
  },
): TrackedList<PlacedInboxItem, ReadonlyArray<InboxItemView>> {
  const listed = {
    ...options,
    skipHiddenChats: true,
    skipRepeatedChats: true,
    followsOwnAnswers: true,
  };
  return {
    tables: INBOX_TABLES,
    findTouched: (changes) => findTouchedRows(db, changes),
    outside: {
      now: describeAllPresence(),
      findTouched: (before) => findRowsOfPresence(db, before),
    },
    readRows: (ids) => addSettledPlace(db, readInboxRows(db, listed, ids)),
    readPlace: ({ cameAt }) => cameAt,
    readTieBreak: ({ item }) => item.arrivedAt,
    show: listNewestItems,
  };
}

/**
 * Tells how to read what is settled and still in the list, all of it or only what changed: every
 * chat, and the mail and invitations that their flag keeps there. Snoozed ones are left out until
 * they come back.
 */
export function trackSettledItems(
  db: DatabaseSync,
  options: { readonly accountIds: ReadonlyArray<string>; readonly clock: ChatClock },
): TrackedList<PlacedInboxItem, ReadonlyArray<InboxItemView>> {
  return {
    tables: INBOX_TABLES,
    findTouched: (changes) => {
      const chatIds = findTouchedChats(db, changes);
      const rowIds = findTouchedRows(db, changes);
      if (chatIds === undefined || rowIds === undefined) return undefined;
      return [...new Set([...chatIds.map((id) => `${CHAT_INBOX_PREFIX}${id}`), ...rowIds])];
    },
    outside: {
      now: describeAllPresence(),
      findTouched: (before) =>
        findChatsOfPresence(db, before).map((id) => `${CHAT_INBOX_PREFIX}${id}`),
    },
    readRows: (ids) =>
      [...readSettledChats(db, options, ids), ...readKeptByFlag(db, options, ids)].toSorted(
        (a, b) => b.cameAt - a.cameAt,
      ),
    readPlace: ({ cameAt }) => cameAt,
    readTieBreak: ({ item }) => item.arrivedAt,
    show: (rows) => rows.map(({ item }) => item),
  };
}

/** Tells how to count the items in some triage states, looking only at what changed. */
export function trackInboxCount(
  db: DatabaseSync,
  states: ReadonlyArray<string>,
  options: { readonly onlyUnread?: boolean } = {},
): TrackedList<ListRow, number> {
  return {
    tables: INBOX_TABLES,
    findTouched: (changes) => findTouchedRows(db, changes),
    readRows: (ids) => readInboxIds(db, states, { ...options, ids }),
    readPlace: () => undefined,
    show: (rows) => rows.length,
  };
}

/** Whether an item came ahead of this Mac's clock, so that it shows the time it is now. */
export function hasItemFromLater(rows: ReadonlyArray<PlacedInboxItem>, nowMs: number): boolean {
  return rows.some(({ item, cameAt }) => KINDS_DATED_BY_ARRIVAL.has(item.kind) && cameAt > nowMs);
}
