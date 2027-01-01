import type { DatabaseSync } from "node:sqlite";

import { sqlGet } from "../../../../store/queryRows.ts";
import { buildChatFileNamesSql } from "../../messages/chatFileNames.ts";
import { IS_MENTION_SQL, IS_UNREAD_SQL } from "./ChatListQuery.ts";
import { COMES_TO_INBOX_SQL } from "./chatNotify.ts";
import { OWN_THREAD_FLAG } from "./shownInChannel.ts";

const IS_IN_OWN_THREAD_SQL = `(i.parent_item_id IS NOT NULL
  AND (i.flags_mask & ${String(OWN_THREAD_FLAG)}) != 0)`;

interface MessageForPerson {
  readonly target_id: string;
  readonly thread_id: string;
  readonly sender: string;
  readonly snippet: string;
  readonly came_at: number;
}

function findNewestUnread(
  db: DatabaseSync,
  containerId: string,
  { isMeantSql, index }: { readonly isMeantSql: string; readonly index: string },
): MessageForPerson | undefined {
  return sqlGet<MessageForPerson>(
    db,
    `SELECT i.id AS target_id, i.thread_id, i.sender_name AS sender, i.created_at AS came_at,
            COALESCE(NULLIF(i.snippet, ''), ${buildChatFileNamesSql("i.id")}, '') AS snippet
     FROM items i INDEXED BY ${index} JOIN containers c ON c.id = i.container_id
     LEFT JOIN inbox_items n ON n.id = 'chat-inbox:' || c.id
     WHERE i.container_id = ? AND ${isMeantSql} AND ${IS_UNREAD_SQL} AND ${COMES_TO_INBOX_SQL}
     ORDER BY i.created_at DESC LIMIT 1`,
    containerId,
  );
}

/**
 * Finds the newest unread message of a conversation that mentions the person or is in a thread of
 * theirs, which its inbox row may have moved past. Each kind has an index of its own.
 */
export function findUnreadForPerson(
  db: DatabaseSync,
  containerId: string,
): MessageForPerson | undefined {
  const mention = findNewestUnread(db, containerId, {
    isMeantSql: IS_MENTION_SQL,
    index: "idx_items_mentions",
  });
  const reply = findNewestUnread(db, containerId, {
    isMeantSql: IS_IN_OWN_THREAD_SQL,
    index: "idx_items_replies",
  });
  return (reply?.came_at ?? 0) > (mention?.came_at ?? 0) ? reply : mention;
}
