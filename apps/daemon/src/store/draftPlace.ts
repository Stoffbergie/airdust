import type { DatabaseSync } from "node:sqlite";

import { sqlGet } from "./queryRows.ts";

/** The message whose thread a draft `d` goes in. Nothing when it goes in the chat itself. */
export const DRAFT_THREAD_SQL = `coalesce(d.reply_json ->> '$.parentId', (
  SELECT parent_item_id FROM items WHERE id = d.reply_json ->> '$.reaction.itemId'
))`;

/** Finds the draft that the message box of a chat or thread shows: the oldest one that waits. */
export function findDraftInBox(
  db: DatabaseSync,
  { channelId, threadParentId }: { readonly channelId: string; readonly threadParentId?: string },
): string | undefined {
  return sqlGet<{ readonly id: string }>(
    db,
    `SELECT i.id FROM inbox_items i
     JOIN drafts d ON d.inbox_id = i.id AND d.state = 'pending_review'
     WHERE i.channel_id = ? AND i.kind = 'agent' AND i.state IN ('open', 'snoozed')
       AND ${DRAFT_THREAD_SQL} IS ?
     ORDER BY i.arrived_at LIMIT 1`,
    channelId,
    threadParentId ?? null,
  )?.id;
}

/** Finds the draft that the row of a chat stands for: the oldest one waiting in the same place. */
export function findDraftOfChatRow(db: DatabaseSync, chatInboxId: string): string | undefined {
  const row = sqlGet<{ readonly id: string }>(
    db,
    `SELECT i.id FROM inbox_items chat
     JOIN inbox_items i ON i.channel_id = chat.channel_id AND i.kind = 'agent' AND i.state = 'open'
     JOIN drafts d ON d.inbox_id = i.id AND d.state = 'pending_review'
     WHERE chat.id = ? AND chat.kind = 'channel'
       AND ${DRAFT_THREAD_SQL} IS CASE
         WHEN chat.id LIKE 'chat-inbox:%' AND chat.thread_id IS NOT chat.channel_id THEN chat.thread_id
       END
     ORDER BY i.arrived_at LIMIT 1`,
    chatInboxId,
  );
  return row?.id;
}
