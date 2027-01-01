// @effect-diagnostics globalDate:off
import type { ChatReactionView } from "@airdust/contracts";
import { buildSenderVisual } from "@airdust/shared/people/senderVisual";

import { parseJsonSafe, sqlAll, sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import {
  buildChatInboxId,
  type ChatOfInboxRow,
  readConnectedAtMs,
  readChatInboxRow,
  showInChatInboxRow,
} from "../../inbox/chatInboxProjection.ts";
import {
  readChatContainerMeta,
  readRowMessageMs,
  updateChatContainerMeta,
} from "../list/chatContainerMeta.ts";
import { chatMessagePreview, type ParsedChatMessage } from "../messages/chatMessage.ts";
import {
  comesToInbox,
  IS_SILENT_POST_SQL,
  readDefaultNotifyRule,
} from "../store/list/chatNotify.ts";
import { isShownFromSql, SELF_FLAG } from "../store/list/shownInChannel.ts";
import { findUnreadForPerson } from "../store/list/unreadForPerson.ts";
import { buildChatMessageId, type ChatMessageTarget } from "../store/messages/chatMessageStore.ts";
import { readPersonNames } from "../store/people/storedChatPeople.ts";

const UNKNOWN_REACTOR = "Somebody";
const NEW_REPLY_MS = 86_400_000;

/** A reaction of somebody else on a message of the person that was not there before. */
export interface NewReaction {
  readonly itemId: string;
  readonly text: string;
  readonly emoji: string;
  readonly by: string | undefined;
}

function countOthers(reaction: ChatReactionView | undefined): number {
  return (reaction?.count ?? 0) - (reaction?.meReacted === true ? 1 : 0);
}

function findAddedReaction(
  reactions: ReadonlyArray<ChatReactionView>,
  before: ReadonlyArray<ChatReactionView>,
): Pick<NewReaction, "emoji" | "by"> | undefined {
  for (const reaction of reactions) {
    const nameOf = ({ key, emoji }: ChatReactionView) => key ?? emoji;
    const known = before.find((other) => nameOf(other) === nameOf(reaction));
    if (countOthers(reaction) <= countOthers(known)) continue;
    const by = reaction.by?.findLast((person) => known?.by?.includes(person) !== true);
    return { emoji: reaction.emoji, by };
  }
  return undefined;
}

/**
 * Finds the reaction these downloaded messages bring that is not stored yet, on the newest message
 * that has one. Of a message that is not stored itself, only when it is newer than what is, as an
 * older one may have had it for long. A thread does not tell how far it is stored, so there it has
 * to be a reply of the last day.
 */
export function findNewReaction(
  store: StoreDb,
  target: ChatMessageTarget,
  messages: ReadonlyArray<ParsedChatMessage>,
): NewReaction | undefined {
  const own = messages.filter(
    ({ senderSubjectId, reactions }) =>
      target.isSelf(senderSubjectId) && reactions.some((reaction) => countOthers(reaction) > 0),
  );
  if (own.length === 0) return undefined;
  const idOf = ({ externalId }: ParsedChatMessage) => buildChatMessageId(target, externalId);
  const rows = sqlAll<{ readonly id: string; readonly reactions_json: string }>(
    store.db,
    `SELECT id, reactions_json FROM items WHERE id IN (SELECT value FROM json_each(?))`,
    JSON.stringify(own.map(idOf)),
  );
  const storedById = new Map(rows.map((row) => [row.id, row.reactions_json]));
  const { completeToMs = Infinity } = readChatContainerMeta(store, target.containerId);
  const connectedAtMs = readConnectedAtMs(store, target.accountId);
  const repliesFromMs = Math.max(connectedAtMs, Date.now() - NEW_REPLY_MS);
  for (const message of own.toSorted((a, b) => b.createdAtMs - a.createdAtMs)) {
    const itemId = idOf(message);
    const stored = storedById.get(itemId);
    const newFromMs = message.parentExternalId === undefined ? completeToMs : repliesFromMs;
    if (stored === undefined && message.createdAtMs <= newFromMs) continue;
    const before = parseJsonSafe<ReadonlyArray<ChatReactionView>>(stored, []);
    const added = findAddedReaction(message.reactions, before);
    if (added !== undefined) return { ...added, itemId, text: chatMessagePreview(message) };
  }
  return undefined;
}

/** Whether a message for the person waits in the inbox, which a reaction may not hide. */
function hasUnreadMessage(store: StoreDb, containerId: string): boolean {
  const row = sqlGet(
    store.db,
    `SELECT 1 FROM inbox_items i JOIN containers c ON c.id = i.channel_id
     JOIN items it ON it.id = i.target_id
     WHERE i.id = ? AND i.state IN ('open', 'snoozed') AND i.unread = 1 AND (it.flags_mask & ${String(SELF_FLAG)}) = 0
       AND NOT ${IS_SILENT_POST_SQL}`,
    buildChatInboxId(containerId),
  );
  return row !== undefined || findUnreadForPerson(store.db, containerId) !== undefined;
}

function readThreadId(store: StoreDb, itemId: string): string | undefined {
  const row = sqlGet<{ readonly thread_id: string }>(
    store.db,
    `SELECT thread_id FROM items WHERE id = ?`,
    itemId,
  );
  return row?.thread_id;
}

function readNewestMessageMs(store: StoreDb, containerId: string): number {
  const newest = sqlGet<{ readonly ms: number | null }>(
    store.db,
    `SELECT MAX(created_at) AS ms FROM items WHERE container_id = ?`,
    containerId,
  );
  return newest?.ms ?? 0;
}

/**
 * Brings a conversation back into the inbox because somebody reacted to a message of the person,
 * unless a mention would not come in from it either.
 */
export function bringReactionIn(
  store: StoreDb,
  chat: ChatOfInboxRow,
  { itemId, text, emoji, by }: NewReaction,
): boolean {
  const { containerId, accountId } = chat;
  const meta = readChatContainerMeta(store, containerId);
  const atMs = Date.now();
  const asMention = { isMention: true, comesWithPosts: false, createdAtMs: atMs };
  const defaultRule = readDefaultNotifyRule(store.db, containerId);
  if (!comesToInbox(asMention, meta.notify, defaultRule)) return false;
  if (hasUnreadMessage(store, containerId)) return false;
  const row = readChatInboxRow(store, containerId);
  const afterMs =
    row === undefined
      ? readNewestMessageMs(store, containerId)
      : readRowMessageMs(meta, row.arrived_at);
  const names = readPersonNames(
    store.db,
    { accountId, chatId: containerId },
    by === undefined ? [] : [by],
  );
  const senderName = names.get(by ?? "") ?? UNKNOWN_REACTOR;
  const visual = buildSenderVisual(senderName);
  showInChatInboxRow(store, chat, {
    itemId,
    threadId: readThreadId(store, itemId) ?? containerId,
    senderName,
    senderInitials: visual.initials,
    senderTint: visual.tint,
    createdAtMs: atMs,
    bodyText: `Reacted ${emoji} to “${text}”`,
    isUnread: true,
  });
  updateChatContainerMeta(store, containerId, { reaction: { atMs, afterMs, by } });
  return true;
}

/**
 * Marks a conversation's inbox row read when somebody's reaction brought it in, on a message that a
 * window shows with the conversation drawn from this moment on.
 */
export function markInboxReactionRead(
  store: StoreDb,
  containerId: string,
  shownFromMs: number,
): boolean {
  const result = store.db
    .prepare(
      `UPDATE inbox_items SET unread = 0 WHERE id = ?1 AND unread = 1 AND EXISTS (
         SELECT 1 FROM items i WHERE i.id = inbox_items.target_id
           AND (i.flags_mask & ${String(SELF_FLAG)}) != 0
           AND i.created_at >= ?2 AND ${isShownFromSql("?2")})`,
    )
    .run(buildChatInboxId(containerId), shownFromMs);
  return Number(result.changes) > 0;
}
