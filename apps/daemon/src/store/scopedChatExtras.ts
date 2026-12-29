import type { DatabaseSync } from "node:sqlite";

import { splitWebLinks } from "@airdust/shared/webLinks";

import type { BodyRow } from "./chatMessageBody.ts";
import { sqlAll } from "./queryRows.ts";
import { writeChatText } from "./scopedChatText.ts";
import { formatLocalIso } from "./ScopedItem.ts";
import { DELETED_FLAG } from "./shownInChannel.ts";

const SIDE_MESSAGE_LIMIT = 10;
const EARLIER_MESSAGES_READ = 300;
const EARLIER_LINK_LIMIT = 8;

interface PlacedRow {
  readonly id: string;
  readonly created_at: number;
}

interface EarlierRow extends BodyRow {
  readonly sender_name: string;
  readonly created_at: number;
  readonly snippet: string;
}

/** A link from a message that is too old to be among those given. */
export interface EarlierLink {
  readonly link: string;
  readonly from: string;
  readonly at: string;
}

/**
 * Finds the messages that were answered with a quote, or that did so, around one message of a chat.
 * They can be far older than what stands next to it.
 */
export function listQuotedWith(
  db: DatabaseSync,
  messageId: string,
  shown: ReadonlyArray<PlacedRow>,
): ReadonlyArray<string> {
  const shownIds = new Set(shown.map(({ id }) => id));
  return sqlAll<{ readonly id: string }>(
    db,
    `WITH first AS (SELECT coalesce(parent_item_id, id) AS id FROM items WHERE id = ?)
     SELECT i.id FROM items i, first
     WHERE i.id = first.id OR i.parent_item_id = first.id
     ORDER BY i.id = first.id DESC, i.created_at DESC LIMIT ?`,
    messageId,
    SIDE_MESSAGE_LIMIT,
  )
    .map(({ id }) => id)
    .filter((id) => !shownIds.has(id));
}

/** Lists the newest links from before a moment in a chat or thread, each once. */
export function listEarlierLinks(
  db: DatabaseSync,
  place: {
    readonly chatId: string;
    readonly threadId: string | undefined;
    readonly beforeMs: number;
  },
): ReadonlyArray<EarlierLink> {
  const rows = sqlAll<EarlierRow>(
    db,
    `SELECT i.sender_name, i.created_at, i.snippet, b.rich_codec, b.rich_ir_blob
     FROM items i LEFT JOIN item_blobs b ON b.item_rowid = i.rowid
     WHERE i.container_id = ?1 AND (?2 IS NULL OR i.parent_item_id = ?2) AND i.created_at < ?3
       AND (i.flags_mask & ${String(DELETED_FLAG)}) = 0
     ORDER BY i.created_at DESC LIMIT ?4`,
    place.chatId,
    place.threadId ?? null,
    place.beforeMs,
    EARLIER_MESSAGES_READ,
  );
  const links = new Map<string, EarlierLink>();
  for (const row of rows) {
    for (const { href } of splitWebLinks(writeChatText(row))) {
      if (href === undefined || links.has(href)) continue;
      links.set(href, { link: href, from: row.sender_name, at: formatLocalIso(row.created_at) });
      if (links.size === EARLIER_LINK_LIMIT) return [...links.values()];
    }
  }
  return [...links.values()];
}
