import type { DatabaseSync } from "node:sqlite";

import { buildChatFileNamesSql } from "../adapters/chatFileNames.ts";
import { IS_MENTION_SQL, IS_UNREAD_SQL } from "./ChatListQuery.ts";
import { COMES_TO_INBOX_SQL } from "./chatNotify.ts";
import { sqlGet } from "./queryRows.ts";

interface UnreadMention {
  readonly target_id: string;
  readonly thread_id: string;
  readonly sender: string;
  readonly snippet: string;
  readonly came_at: number;
}

/** Finds the newest unread mention of a conversation, which its inbox row may have moved past. */
export function findUnreadMention(
  db: DatabaseSync,
  containerId: string,
): UnreadMention | undefined {
  return sqlGet<UnreadMention>(
    db,
    `SELECT i.id AS target_id, i.thread_id, i.sender_name AS sender, i.created_at AS came_at,
            COALESCE(NULLIF(i.snippet, ''), ${buildChatFileNamesSql("i.id")}, '') AS snippet
     FROM items i JOIN containers c ON c.id = i.container_id
     LEFT JOIN inbox_items n ON n.id = 'chat-inbox:' || c.id
     WHERE i.container_id = ? AND ${IS_MENTION_SQL} AND ${IS_UNREAD_SQL} AND ${COMES_TO_INBOX_SQL}
     ORDER BY i.created_at DESC LIMIT 1`,
    containerId,
  );
}
