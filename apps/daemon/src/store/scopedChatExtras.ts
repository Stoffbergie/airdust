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
 * They can be far older than what stands next to it. In a thread that is only the quoted message.
 */
export function listQuotedWith(
  db: DatabaseSync,
  messageId: string,
  options: { readonly isInThread: boolean; readonly shownIds: ReadonlyArray<string> },
): ReadonlyArray<string> {
  return sqlAll<{ readonly id: string }>(
    db,
    `WITH asked AS (
       SELECT container_id, answers_item_id,
         CASE WHEN ?2 = 0 THEN coalesce(parent_item_id, id) END AS first_id
       FROM items WHERE id = ?1
     )
     SELECT i.id FROM asked CROSS JOIN items i
     WHERE (i.id = asked.answers_item_id OR i.id = asked.first_id
         OR i.parent_item_id = asked.first_id)
       AND +i.container_id = asked.container_id
       AND i.id NOT IN (SELECT value FROM json_each(?3))
     ORDER BY i.id IS asked.answers_item_id DESC, i.id IS asked.first_id DESC, i.created_at DESC
     LIMIT ?4`,
    messageId,
    options.isInThread ? 1 : 0,
    JSON.stringify(options.shownIds),
    SIDE_MESSAGE_LIMIT,
  ).map(({ id }) => id);
}

function listLinks(
  db: DatabaseSync,
  chatId: string,
  message: BodyRow & { readonly snippet: string },
): ReadonlyArray<string> {
  return splitWebLinks(writeChatText(db, chatId, message)).flatMap(({ href }) => href ?? []);
}

/**
 * Lists the newest links from before a moment in a chat, each once. For a thread those of other
 * threads are left out.
 */
export function listEarlierLinks(
  db: DatabaseSync,
  place: {
    readonly chatId: string;
    readonly threadId: string | undefined;
    readonly beforeMs: number;
    readonly shown: ReadonlyArray<BodyRow & { readonly id: string; readonly snippet: string }>;
  },
): ReadonlyArray<EarlierLink> {
  const rows = sqlAll<EarlierRow>(
    db,
    `SELECT i.sender_name, i.created_at, i.snippet, b.rich_codec, b.rich_ir_blob
     FROM items i LEFT JOIN item_blobs b ON b.item_rowid = i.rowid
     WHERE i.container_id = ?1 AND i.created_at < ?3
       AND (?2 IS NULL OR i.parent_item_id IS NULL OR i.parent_item_id = ?2)
       AND i.id NOT IN (SELECT value FROM json_each(?5))
       AND (i.flags_mask & ${String(DELETED_FLAG)}) = 0
     ORDER BY i.created_at DESC LIMIT ?4`,
    place.chatId,
    place.threadId ?? null,
    place.beforeMs,
    EARLIER_MESSAGES_READ,
    JSON.stringify(place.shown.map(({ id }) => id)),
  );
  const shownLinks = new Set(
    place.shown.flatMap((message) => listLinks(db, place.chatId, message)),
  );
  const links = new Map<string, EarlierLink>();
  for (const row of rows) {
    for (const href of listLinks(db, place.chatId, row)) {
      if (shownLinks.has(href) || links.has(href)) continue;
      links.set(href, { link: href, from: row.sender_name, at: formatLocalIso(row.created_at) });
      if (links.size === EARLIER_LINK_LIMIT) return [...links.values()];
    }
  }
  return [...links.values()];
}
