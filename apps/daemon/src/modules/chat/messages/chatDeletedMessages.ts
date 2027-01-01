import type { AvatarTint } from "@airdust/contracts";

import { sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { isAnswered } from "../../writing/store/storedReplies.ts";
import { DELETED_FLAG } from "../store/list/shownInChannel.ts";
import {
  buildChatMessageId,
  type ChatMessageTarget,
  countDeletedReply,
  storeChatMessages,
} from "../store/messages/chatMessageStore.ts";
import { DELETED_TEXT } from "../store/messages/chatQuotes.ts";
import { readAnsweredExternalId } from "../store/messages/quotedThreads.ts";
import type { ChatMessagePage } from "../sync/chatDriver.ts";
import { markProjectedChatMessageDeleted } from "./chatDeletedInboxRow.ts";
import type { ParsedChatMessage } from "./chatMessage.ts";

/** Longer than a download that began before the message was deleted can take. */
const REMEMBERED_MS = 10 * 60_000;

const deletedAtMs = new Map<string, number>();

/** Remembers that Teams or Slack deleted a message of the person. */
export function noteChatMessageDeleted(itemId: string): void {
  const nowMs = performance.now();
  for (const [id, atMs] of deletedAtMs) {
    if (nowMs - atMs > REMEMBERED_MS) deletedAtMs.delete(id);
  }
  deletedAtMs.set(itemId, nowMs);
}

/** Whether a download that still has this message is older than its deletion. */
function wasChatMessageDeleted(itemId: string): boolean {
  const atMs = deletedAtMs.get(itemId);
  return atMs !== undefined && performance.now() - atMs <= REMEMBERED_MS;
}

/** Lets a message in again that a page asked for after its deletion has, as that was undone. */
export function forgetEarlierDeletion(itemId: string, askedAtMs: number): void {
  const atMs = deletedAtMs.get(itemId);
  if (atMs !== undefined && askedAtMs > atMs) deletedAtMs.delete(itemId);
}

/** What stays in the place of a deleted message, so that its replies still belong somewhere. */
function readDeletedPlace(store: StoreDb, itemId: string): ParsedChatMessage | undefined {
  const row = sqlGet<{
    readonly external_id: string;
    readonly own_subject_id: string;
    readonly sender_name: string;
    readonly sender_initials: string;
    readonly sender_tint: AvatarTint;
    readonly created_at: number;
    readonly reply_count: number;
  }>(
    store.db,
    `SELECT external_id, iif((flags_mask & 8) != 0, sender_subject_id, '') AS own_subject_id,
       sender_name, sender_initials, sender_tint, created_at, reply_count
     FROM items WHERE id = ?`,
    itemId,
  );
  if (row === undefined) return undefined;
  return {
    externalId: row.external_id,
    senderSubjectId: row.own_subject_id,
    senderName: row.sender_name,
    senderInitials: row.sender_initials,
    senderTint: row.sender_tint,
    createdAtMs: row.created_at,
    bodyText: DELETED_TEXT,
    blocks: [{ kind: "text", spans: [{ text: DELETED_TEXT }] }],
    isMention: false,
    replyCount: row.reply_count,
    reactions: [],
    files: [],
    links: [],
    isDeleted: true,
  };
}

/** Lists what a page has as the place of a deleted message, and is stored with its words still. */
function listNewPlaces(
  store: StoreDb,
  target: ChatMessageTarget,
  messages: ReadonlyArray<ParsedChatMessage>,
): ReadonlyArray<string> {
  const hasWords = (externalId: string) =>
    sqlGet(
      store.db,
      `SELECT 1 FROM items WHERE id = ? AND (flags_mask & ${String(DELETED_FLAG)}) = 0`,
      buildChatMessageId(target, externalId),
    ) !== undefined;
  return messages
    .filter(({ isDeleted, externalId }) => isDeleted === true && hasWords(externalId))
    .map(({ externalId }) => externalId);
}

/** Removes a deleted message, and returns whether it was stored. */
function removeMessage(store: StoreDb, itemId: string): boolean {
  countDeletedReply(store, itemId);
  return store.deleteItem(itemId);
}

/** Leaves only the place of a deleted message, and returns whether that is new. */
function emptyPlace(store: StoreDb, target: ChatMessageTarget, itemId: string): boolean {
  const place = readDeletedPlace(store, itemId);
  return place !== undefined && storeChatMessages(store, target, [place]);
}

/**
 * Removes the messages a page says were deleted, and returns whether any were stored here. Slack
 * sends what stays in the place of one with replies, and the others do not. That takes its words
 * out of the inbox first.
 */
export function removeDeletedMessages(
  store: StoreDb,
  target: ChatMessageTarget,
  page: ChatMessagePage,
): boolean {
  const { deletedStartId } = page;
  const placeIds = new Set(listNewPlaces(store, target, page.messages));
  if (deletedStartId !== undefined) placeIds.add(deletedStartId);
  const repliedToIds = new Set(
    page.messages.flatMap(({ parentExternalId, blocks }) => [
      parentExternalId,
      readAnsweredExternalId(blocks),
    ]),
  );
  let changed = false;
  for (const externalId of [...placeIds, ...page.findDeleted(target)]) {
    const itemId = buildChatMessageId(target, externalId);
    const keepsPlace =
      placeIds.has(externalId) ||
      (target.source !== "slack" &&
        (repliedToIds.has(externalId) || isAnswered(store.db, target.containerId, itemId)));
    const isNew = keepsPlace ? emptyPlace(store, target, itemId) : removeMessage(store, itemId);
    if (!isNew) continue;
    markProjectedChatMessageDeleted(store, target.containerId, itemId);
    changed = true;
  }
  return changed;
}

/** Leaves out messages of the person that were deleted after these were asked for. */
export function dropDeletedMessages(
  target: ChatMessageTarget,
  messages: ReadonlyArray<ParsedChatMessage>,
): ReadonlyArray<ParsedChatMessage> {
  const isGone = ({ senderSubjectId, externalId }: ParsedChatMessage) =>
    target.isSelf(senderSubjectId) && wasChatMessageDeleted(buildChatMessageId(target, externalId));
  return messages.filter((message) => !isGone(message));
}
