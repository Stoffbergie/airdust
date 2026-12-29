import type { DatabaseSync } from "node:sqlite";

import type { ChatMessageView } from "@airdust/contracts";

import { type ChatClock, formatChatActivityTime } from "./chatTimeLabels.ts";
import { sqlGet } from "./queryRows.ts";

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
