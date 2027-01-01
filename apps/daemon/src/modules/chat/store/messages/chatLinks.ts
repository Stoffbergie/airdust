import type { DatabaseSync } from "node:sqlite";

import type { SharedLinkView } from "@airdust/contracts";
import { toAddressKey } from "@airdust/shared/links/pageLinks";

import { sqlAll } from "../../../../store/queryRows.ts";
import { DELETED_FLAG, SELF_FLAG } from "../list/shownInChannel.ts";
import { readAuthorId } from "./chatAuthorId.ts";
import { type BodyRow, readMessageLinks } from "./chatMessageBody.ts";
import { formatChatSent } from "./chatSent.ts";
import type { ChatClock } from "./chatTimeLabels.ts";

const MOST_MESSAGES_READ = 5_000;
const MOST_LINKS = 200;

/**
 * Lists the web addresses that were sent in a conversation, each once for everyone who sent it, the
 * latest first and at most 200.
 */
export function queryChatLinks(
  db: DatabaseSync,
  channelId: string,
  clock: ChatClock,
): ReadonlyArray<SharedLinkView> {
  interface LinkRow extends BodyRow {
    readonly account_id: string;
    readonly sender_subject_id: string;
    readonly flags_mask: number;
    readonly sender_name: string;
    readonly is_self: number;
    readonly created_at: number;
  }
  const messages = sqlAll<LinkRow>(
    db,
    `SELECT i.account_id, i.sender_subject_id, i.flags_mask, i.sender_name, i.created_at, (i.flags_mask & ${String(SELF_FLAG)}) != 0 AS is_self,
       i.snippet, b.rich_codec, b.rich_ir_blob
     FROM (SELECT items.rowid, items.* FROM items
         JOIN containers c ON c.id = items.container_id AND c.is_included = 1
         JOIN accounts a ON a.id = c.account_id AND a.enabled = 1
       WHERE items.container_id = ? AND (items.flags_mask & ${String(DELETED_FLAG)}) = 0
         AND items.id NOT LIKE 'msg-local-%'
       ORDER BY items.created_at DESC LIMIT ${String(MOST_MESSAGES_READ)}) i
     JOIN item_blobs b ON b.item_rowid = i.rowid
     WHERE b.rich_codec != 0 OR CAST(b.rich_ir_blob AS TEXT) LIKE '%http%'
     ORDER BY i.created_at DESC`,
    channelId,
  );
  const links = new Map<string, SharedLinkView>();
  for (const message of messages) {
    if (links.size >= MOST_LINKS) break;
    const { sender_name: name, is_self: isSelf, created_at: atMs } = message;
    const sent = formatChatSent({ name, isSelf: isSelf === 1, atMs }, clock);
    const authorId = readAuthorId(message);
    for (const { url, title } of readMessageLinks(message)) {
      const key = `${authorId ?? ""} ${toAddressKey(url)}`;
      const known = links.get(key);
      links.set(
        key,
        known ? { ...known, title: known.title ?? title } : { url, title, sent, authorId },
      );
    }
  }
  return [...links.values()].slice(0, MOST_LINKS);
}
