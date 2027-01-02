import type { AvatarTint, ChatSourceId } from "@airdust/contracts";
import { isChatSource } from "@airdust/shared/accounts/chatSources";

import { sqlGet } from "../../../../store/queryRows.ts";
import type { StoreDb } from "../../../../store/StoreDb.ts";
import { filterAccounts } from "../../../agents/scoped/ScopedItem.ts";
import { isChatWithSelf } from "./chatWithSelf.ts";
import { DELETED_FLAG, SELF_FLAG } from "./shownInChannel.ts";

/** A chat, or a thread in it, with the message that an answer there is for. */
export interface ChatToAnswer {
  readonly channelId: string;
  readonly name: string;
  readonly accountId: string;
  readonly accountAddress: string;
  readonly source: ChatSourceId;
  /** The message that starts the thread. Nothing for an answer in the chat itself. */
  readonly parentId?: string | undefined;
  /**
   * The message that starts the thread of the answered one, or that one itself. Nothing when the id
   * was that of the chat.
   */
  readonly rootId?: string | undefined;
  readonly answered: ChatMessageRow;
}

interface ChatMessageRow {
  readonly id: string;
  readonly author: string;
  readonly initials: string;
  readonly tint: AvatarTint;
  readonly avatarUrl: string | null;
  readonly text: string;
  readonly createdAt: number;
}

/** A chat that a connection may see. */
export interface AllowedChat {
  readonly id: string;
  readonly name: string;
  readonly kind: string;
  readonly source: ChatSourceId;
  readonly accountId: string;
  readonly accountAddress: string;
}

const SELECT_MESSAGE = `SELECT id, sender_name AS author, sender_initials AS initials,
  sender_tint AS tint, sender_avatar_url AS avatarUrl, snippet AS text, created_at AS createdAt
  FROM items`;

/**
 * A message to answer, that is still there. It is somebody else's, except in the chat a person has
 * with themselves. One written here may still be on its way.
 */
function answerableSql(store: StoreDb, channelId: string): string {
  const leftOut = isChatWithSelf(store, channelId) ? DELETED_FLAG : DELETED_FLAG | SELF_FLAG;
  return `(flags_mask & ${String(leftOut)}) = 0 AND id NOT LIKE 'msg-local-%'`;
}

/** Finds a chat by its id, in the allowed accounts and unless the owner has hidden it. */
function findChat(
  store: StoreDb,
  accountIds: ReadonlyArray<string>,
  channelId: string,
): AllowedChat | undefined {
  const accounts = filterAccounts(accountIds);
  const chat = sqlGet<Omit<AllowedChat, "source"> & { readonly source: string }>(
    store.db,
    `SELECT c.id, c.name, c.kind, c.source, c.account_id AS accountId,
            coalesce(a.address, c.name) AS accountAddress
     FROM containers c JOIN accounts a ON a.id = c.account_id
     WHERE c.id = ? AND c.kind IN ('channel', 'dm') AND c.is_included = 1 AND a.enabled = 1
       AND c.${accounts.sql}`,
    channelId,
    ...accounts.ids,
  );
  if (chat === undefined || !isChatSource(chat.source)) return undefined;
  return { ...chat, source: chat.source };
}

/** The message an id means: its own, or that of an entry in the inbox. */
function findNamedMessage(store: StoreDb, id: string) {
  return sqlGet<{
    readonly id: string;
    readonly channelId: string;
    readonly rootId: string | null;
  }>(
    store.db,
    `SELECT id, container_id AS channelId, parent_item_id AS rootId FROM items
     WHERE id IN (?1, (SELECT target_id FROM inbox_items WHERE id = ?1))
       AND container_id IS NOT NULL LIMIT 1`,
    id,
  );
}

function findNewestToAnswer(store: StoreDb, channelId: string): ChatMessageRow | undefined {
  return sqlGet<ChatMessageRow>(
    store.db,
    `${SELECT_MESSAGE} WHERE container_id = ? AND ${answerableSql(store, channelId)}
     ORDER BY created_at DESC LIMIT 1`,
    channelId,
  );
}

/** Finds the chat an id stands for: its own, or that of one of its messages or inbox entries. */
export function findChatOf(
  store: StoreDb,
  accountIds: ReadonlyArray<string>,
  id: string,
): AllowedChat | undefined {
  const entry = sqlGet<{ readonly channelId: string | null }>(
    store.db,
    `SELECT channel_id AS channelId FROM inbox_items WHERE id = ? AND kind != 'agent'`,
    id,
  );
  const channelId = findNamedMessage(store, id)?.channelId ?? entry?.channelId;
  return findChat(store, accountIds, channelId ?? id);
}

/** Finds the one message an id is of, also the person's own. The id of a chat finds nothing. */
export function findChatMessage(
  store: StoreDb,
  accountIds: ReadonlyArray<string>,
  id: string,
): { readonly chat: AllowedChat; readonly message: ChatMessageRow } | undefined {
  const chat = findChatOf(store, accountIds, id);
  if (chat === undefined) return undefined;
  const message = sqlGet<ChatMessageRow>(
    store.db,
    `${SELECT_MESSAGE} WHERE id = ? AND container_id = ? AND id NOT LIKE 'msg-local-%'
       AND (flags_mask & ${String(DELETED_FLAG)}) = 0`,
    id,
    chat.id,
  );
  return message && { chat, message };
}

/**
 * Finds what an id of a chat, of a message in it or of its entry in the inbox asks to answer. In a
 * channel an answer goes under a message, so there the message has to be named.
 */
export function findChatToAnswer(
  store: StoreDb,
  accountIds: ReadonlyArray<string>,
  id: string,
): ChatToAnswer | "unknownMessage" | undefined {
  const named = findNamedMessage(store, id);
  const chat = findChatOf(store, accountIds, id);
  if (chat === undefined) return undefined;
  const { id: channelId, name, accountId, accountAddress, source } = chat;
  const place = { channelId, name, accountId, accountAddress, source };
  if (named === undefined) {
    const newest = chat.kind === "dm" ? findNewestToAnswer(store, channelId) : undefined;
    return newest === undefined ? "unknownMessage" : { ...place, answered: newest };
  }
  const answered = sqlGet<ChatMessageRow>(
    store.db,
    `${SELECT_MESSAGE} WHERE id = ? AND ${answerableSql(store, channelId)}`,
    named.id,
  );
  if (answered === undefined) return "unknownMessage";
  const rootId = named.rootId ?? named.id;
  const parentId = chat.kind === "channel" ? rootId : undefined;
  return { ...place, parentId, rootId, answered };
}
