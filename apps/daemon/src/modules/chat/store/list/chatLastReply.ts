import type { DatabaseSync } from "node:sqlite";

import type { ChatMessageView } from "@airdust/contracts";

import { sqlAll, sqlGet } from "../../../../store/queryRows.ts";
import { type ChatClock, formatChatActivityTime } from "../messages/chatTimeLabels.ts";
import { IS_FOR_PERSON_SQL, IS_UNREAD_SQL } from "./ChatListQuery.ts";
import { DELETED_FLAG, SELF_FLAG } from "./shownInChannel.ts";

interface LastReplyRow {
  readonly sender_name: string;
  readonly is_self: number;
  readonly created_at: number;
}

/**
 * Tells who replied last to a message in the timeline, unless a later reply is missing here. Slack
 * counts its replies. Teams does not, but the timeline only goes back to the last gap.
 */
export function readLastReply(
  db: DatabaseSync,
  row: { readonly id: string; readonly reply_count: number },
  clock: ChatClock,
): ChatMessageView["lastReply"] {
  if (row.reply_count === 0) return undefined;
  const reply = sqlGet<LastReplyRow>(
    db,
    `SELECT sender_name, (flags_mask & 8) != 0 AS is_self, created_at FROM items
     WHERE parent_item_id = ?1 AND id NOT LIKE 'msg-local-%'
       AND ?2 <= (SELECT count(*) FROM items WHERE parent_item_id = ?1 AND id NOT LIKE 'msg-local-%')
     ORDER BY created_at DESC, external_id DESC LIMIT 1`,
    row.id,
    row.reply_count,
  );
  if (reply === undefined) return undefined;
  return {
    author: reply.sender_name,
    isSelf: reply.is_self === 1,
    time: formatChatActivityTime(reply.created_at, clock),
  };
}

/** Counts the unread replies for the person in each of the threads that start with these messages. */
export function countUnreadReplies(
  db: DatabaseSync,
  parentIds: ReadonlyArray<string>,
): ReadonlyMap<string, number> {
  if (parentIds.length === 0) return new Map();
  const rows = sqlAll<{ readonly parent_id: string; readonly count: number }>(
    db,
    `SELECT i.parent_item_id AS parent_id, count(*) AS count
     FROM items i JOIN containers c ON c.id = i.container_id
     LEFT JOIN inbox_items n ON n.id = 'chat-inbox:' || c.id
     WHERE i.parent_item_id IN (SELECT value FROM json_each(?))
       AND (i.flags_mask & ${String(SELF_FLAG | DELETED_FLAG)}) = 0
       AND ${IS_FOR_PERSON_SQL} AND ${IS_UNREAD_SQL}
     GROUP BY i.parent_item_id`,
    JSON.stringify(parentIds),
  );
  return new Map(rows.map(({ parent_id, count }) => [parent_id, count]));
}
