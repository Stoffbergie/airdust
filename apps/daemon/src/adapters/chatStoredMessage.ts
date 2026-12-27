import { sqlGet } from "../store/queryRows.ts";
import { MENTION_FLAG, READ_FLAG, UNNAMED_FLAG } from "../store/shownInChannel.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { ParsedChatMessage } from "./chatMessage.ts";

interface StoredMessage {
  readonly revision: string;
  readonly flagsMask: number;
  readonly editedAtMs: number | null;
}

/** Reads what is kept of a message to see whether it changed. */
export function readStoredMessage(store: StoreDb, itemId: string): StoredMessage | undefined {
  return sqlGet<StoredMessage>(
    store.db,
    `SELECT b.provider_rev AS revision, i.flags_mask AS flagsMask, i.edited_at AS editedAtMs
     FROM items i JOIN item_blobs b ON b.item_rowid = i.rowid WHERE i.id = ?`,
    itemId,
  );
}

/**
 * What stays of a stored message. While someone in it cannot be told, nor can whether it mentions
 * the person, so it still does if it did.
 */
export function readKeptFlags(message: ParsedChatMessage, stored?: StoredMessage): number {
  const mention = message.unnamedSource === undefined ? 0 : (stored?.flagsMask ?? 0) & MENTION_FLAG;
  return mention | (isMentionFoundLater(message, stored) ? READ_FLAG : 0);
}

/**
 * Whether a stored reply turns out to mention the person, or may do so, though nobody edited it.
 * Only the way it is read has changed then, which is no news.
 */
function isMentionFoundLater(message: ParsedChatMessage, stored?: StoredMessage): boolean {
  if (stored === undefined || message.parentExternalId === undefined) return false;
  const wasSettled = (stored.flagsMask & (MENTION_FLAG | UNNAMED_FLAG)) === 0;
  const maySayMore = message.isMention || message.unnamedSource !== undefined;
  return wasSettled && maySayMore && stored.editedAtMs === (message.editedAtMs ?? null);
}
