import { asRecord, asString } from "../../../formats/jsonValue.ts";
import { sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { COMES_TO_INBOX_SQL } from "../store/list/chatNotify.ts";
import {
  IS_THREAD_REPLY_SQL,
  MENTION_FLAG,
  READ_FLAG,
  UNNAMED_FLAG,
} from "../store/list/shownInChannel.ts";
import { decodeMessageBody } from "../store/messages/storedMessageBody.ts";
import type { ParsedChatMessage } from "./chatMessage.ts";

interface StoredMessage {
  readonly revision: string;
  readonly flagsMask: number;
  readonly editedAtMs: number | null;
  /** The first message of the thread it is in. */
  readonly parentId: string | null;
  /** A reply that was not for the person, so nothing says whether they read it. */
  readonly isOthersReply: 0 | 1;
}

/** Reads what is kept of a message to see whether it changed. */
export function readStoredMessage(store: StoreDb, itemId: string): StoredMessage | undefined {
  return sqlGet<StoredMessage>(
    store.db,
    `SELECT b.provider_rev AS revision, i.flags_mask AS flagsMask, i.edited_at AS editedAtMs,
       i.parent_item_id AS parentId,
       (${IS_THREAD_REPLY_SQL} AND c.kind != 'dm' AND (i.flags_mask & ${String(MENTION_FLAG)}) = 0
         AND NOT ${COMES_TO_INBOX_SQL}) AS isOthersReply
     FROM items i JOIN item_blobs b ON b.item_rowid = i.rowid JOIN containers c ON c.id = i.container_id
     WHERE i.id = ?`,
    itemId,
  );
}

function isEditedSince(message: ParsedChatMessage, stored: StoredMessage): boolean {
  return stored.editedAtMs !== (message.editedAtMs ?? null);
}

/**
 * What stays of a stored message nobody edited. While someone in it cannot be told, nor can whether
 * it mentions the person, so it still does if it did.
 */
export function readKeptMention(message: ParsedChatMessage, stored?: StoredMessage): number {
  if (stored === undefined || message.unnamedSource === undefined) return 0;
  return isEditedSince(message, stored) ? 0 : stored.flagsMask & MENTION_FLAG;
}

/**
 * Settles whether a stored reply was read, before it is stored as one that is for the person or may
 * be. An edit is news to them. Without one only the way it is read has changed, which is not. What
 * is known of a reply that was for them before stays as it is.
 */
export function settleReplyRead(
  store: StoreDb,
  itemId: string,
  message: ParsedChatMessage,
  stored: StoredMessage,
): void {
  const mayBeForPerson =
    message.isMention || message.isInOwnThread === true || message.unnamedSource !== undefined;
  if (stored.isOthersReply === 0 || !mayBeForPerson) return;
  const isEdited = isEditedSince(message, stored);
  if (!isEdited && (stored.flagsMask & UNNAMED_FLAG) !== 0) return;
  const flagsMask = isEdited ? stored.flagsMask & ~READ_FLAG : stored.flagsMask | READ_FLAG;
  store.db.prepare(`UPDATE items SET flags_mask = ? WHERE id = ?`).run(flagsMask, itemId);
}

/** Finds the address of the picture an app gave a message, by the sender id made for it. */
export function findStoredSenderPictureUrl(
  store: StoreDb,
  accountId: string,
  senderSubjectId: string,
): string | undefined {
  const row = sqlGet<{
    readonly codec: number;
    readonly body: Uint8Array;
    readonly snippet: string;
  }>(
    store.db,
    `SELECT rich_codec AS codec, rich_ir_blob AS body, snippet
     FROM items JOIN item_blobs ON item_rowid = items.rowid
     WHERE account_id = ? AND sender_subject_id = ? ORDER BY created_at DESC LIMIT 1`,
    accountId,
    senderSubjectId,
  );
  return (
    row &&
    asString(asRecord(decodeMessageBody(row.codec, row.body, row.snippet))["senderPictureUrl"])
  );
}
