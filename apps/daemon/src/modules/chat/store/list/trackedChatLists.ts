import type { DatabaseSync } from "node:sqlite";

import type { ChatChannelView, DirectMessageView } from "@airdust/contracts";

import { sqlAll } from "../../../../store/queryRows.ts";
import type { ChangesByTable, TrackedList } from "../../../../store/trackedList.ts";
import { toPersonKey } from "../../../people/store/personPictures.ts";
import {
  describeAllPresence,
  listPresenceChanges,
} from "../../../presence/store/peoplePresence.ts";
import type { ChatClock } from "../messages/chatTimeLabels.ts";
import { queryChatChannels, queryDirectMessages } from "./ChatListQuery.ts";
import { CHAT_INBOX_PREFIX } from "./chatsWithoutRow.ts";

/** The tables that the chat lists can follow row by row. */
export const CHAT_LIST_TABLES = ["items", "containers", "inbox_items"] as const;

/**
 * Finds the chats that changes can have touched, with their copies under other accounts because one
 * copy decides whether another shows. Of a chat that is gone the copies are not known.
 */
export function findTouchedChats(
  db: DatabaseSync,
  { items, containers, inbox_items: inboxItems }: ChangesByTable,
): ReadonlyArray<string> | undefined {
  const changedIds = JSON.stringify(containers?.ids ?? []);
  const copies = sqlAll<{ readonly chat_id: string; readonly id: string }>(
    db,
    `SELECT c.id AS chat_id, a.id || ':' || c.external_id AS id
     FROM containers c CROSS JOIN accounts a WHERE c.id IN (SELECT value FROM json_each(?))`,
    changedIds,
  );
  const found = new Set(copies.map((copy) => copy.chat_id));
  if (containers?.ids.some((id) => !found.has(id)) === true) return undefined;
  const inboxChatIds = (inboxItems?.ids ?? [])
    .filter((id) => id.startsWith(CHAT_INBOX_PREFIX))
    .map((id) => id.slice(CHAT_INBOX_PREFIX.length));
  const ids = [
    ...found,
    ...copies.map((copy) => copy.id),
    ...(items?.chatIds ?? []),
    ...inboxChatIds,
  ];
  return [...new Set(ids)];
}

/** Finds the one-to-one chats with the people whose state differs from an earlier text of it. */
export function findChatsOfPresence(db: DatabaseSync, before: string): ReadonlyArray<string> {
  const changed = new Set(listPresenceChanges(before, describeAllPresence()));
  if (changed.size === 0) return [];
  const people = sqlAll<{
    readonly id: string;
    readonly accountId: string;
    readonly personId: string;
  }>(
    db,
    `SELECT DISTINCT dm_id AS id, account_id AS accountId, value_norm AS personId
     FROM identity_endpoints
     WHERE dm_id IS NOT NULL AND (instr(value_norm, '/') > 0
       OR account_id || ' ' || lower(value_norm) IN (SELECT value FROM json_each(?)))`,
    JSON.stringify([...changed]),
  );
  return people
    .filter(({ accountId, personId }) => changed.has(`${accountId} ${toPersonKey(personId)}`))
    .map(({ id }) => id);
}

/** Tells how to read the channels and the direct messages, all of them or only what changed. */
export function trackChatLists(
  db: DatabaseSync,
  clock: ChatClock,
): {
  readonly channels: TrackedList<ChatChannelView, ReadonlyArray<ChatChannelView>>;
  readonly directMessages: TrackedList<DirectMessageView, ReadonlyArray<DirectMessageView>>;
} {
  const findTouched = (changes: ChangesByTable) => findTouchedChats(db, changes);
  return {
    channels: {
      tables: CHAT_LIST_TABLES,
      findTouched,
      readRows: (ids) => queryChatChannels(db, clock, ids),
      readPlace: (channel) => `${channel.source} ${channel.name}`,
      show: (channels) => channels,
    },
    directMessages: {
      tables: CHAT_LIST_TABLES,
      findTouched,
      outside: {
        now: describeAllPresence(),
        findTouched: (before) => findChatsOfPresence(db, before),
      },
      readRows: (ids) => queryDirectMessages(db, clock, ids),
      readPlace: (chat) => chat.lastMessage.atMs,
      show: (chats) => chats,
    },
  };
}
