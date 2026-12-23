const ALSO_IN_CHANNEL_FLAG = 128;

/**
 * SQL that is true for a message `i` that its conversation shows. Replies are only in their thread,
 * except one that was also sent to the channel and one whose first message is older than what is
 * stored of the conversation.
 */
export const SHOWN_IN_CHANNEL_SQL = `(
  i.parent_item_id IS NULL OR (i.flags_mask & ${String(ALSO_IN_CHANNEL_FLAG)}) != 0
  OR NOT EXISTS (
    SELECT 1 FROM items p JOIN containers c ON c.id = p.container_id
    WHERE p.id = i.parent_item_id
      AND p.created_at >= IFNULL(json_extract(c.meta_json, '$.completeFromMs'), 0)))`;
