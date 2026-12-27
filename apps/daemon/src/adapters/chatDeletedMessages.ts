import type { AvatarTint } from "@airdust/contracts";

import { sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { hasStoredReplies } from "../store/storedReplies.ts";
import { markProjectedChatMessageDeleted } from "./chatDeletedInboxRow.ts";
import type { ChatMessagePage } from "./chatDriver.ts";
import type { ParsedChatMessage } from "./chatMessage.ts";
import {
  buildChatMessageId,
  type ChatMessageTarget,
  storeChatMessages,
} from "./chatMessageStore.ts";

/** Longer than a download that began before the message was deleted can take. */
const REMEMBERED_MS = 10 * 60_000;
const DELETED_TEXT = "This message was deleted.";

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

/** What stays in the place of a deleted message, so that its replies still belong somewhere. */
function readDeletedPlace(store: StoreDb, itemId: string): ParsedChatMessage | undefined {
  const row = sqlGet<{
    readonly external_id: string;
    readonly sender_name: string;
    readonly sender_initials: string;
    readonly sender_tint: AvatarTint;
    readonly created_at: number;
    readonly reply_count: number;
  }>(
    store.db,
    `SELECT external_id, sender_name, sender_initials, sender_tint, created_at, reply_count
     FROM items WHERE id = ?`,
    itemId,
  );
  if (row === undefined) return undefined;
  return {
    externalId: row.external_id,
    senderSubjectId: "",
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
  };
}

/** Leaves only the place of a deleted message, and returns whether that is new. */
function emptyPlace(store: StoreDb, target: ChatMessageTarget, itemId: string): boolean {
  const place = readDeletedPlace(store, itemId);
  return place !== undefined && storeChatMessages(store, target, [place]);
}

/**
 * Removes the messages a page says were deleted, and returns whether any were stored here. Slack
 * sends what stays in the place of one with replies, and Teams does not.
 */
export function removeDeletedMessages(
  store: StoreDb,
  target: ChatMessageTarget,
  page: ChatMessagePage,
): boolean {
  const { deletedStartId } = page;
  const startIds = deletedStartId === undefined ? [] : [deletedStartId];
  let changed = false;
  for (const externalId of [...startIds, ...page.findDeleted(target)]) {
    const itemId = buildChatMessageId(target, externalId);
    const keepsPlace =
      externalId === deletedStartId ||
      (target.source === "teams" && hasStoredReplies(store.db, itemId));
    const isNew = keepsPlace ? emptyPlace(store, target, itemId) : store.deleteItem(itemId);
    if (!isNew) continue;
    markProjectedChatMessageDeleted(store, target.containerId, itemId);
    changed = true;
  }
  return changed;
}

/** Leaves out messages of the person that were deleted after this page was asked for. */
export function dropDeletedMessages(
  target: ChatMessageTarget,
  page: ChatMessagePage,
): ChatMessagePage {
  const isGone = ({ senderSubjectId, externalId }: ParsedChatMessage) =>
    target.isSelf(senderSubjectId) && wasChatMessageDeleted(buildChatMessageId(target, externalId));
  return { ...page, messages: page.messages.filter((message) => !isGone(message)) };
}
