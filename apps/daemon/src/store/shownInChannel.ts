const ALSO_IN_CHANNEL_FLAG = 128;

/**
 * SQL that is true for a message `i` that its conversation shows. Replies are only in their thread,
 * except one that was also sent to the channel and one whose first message is older than what is
 * stored of the conversation. A reply older than that itself is not shown either.
 */
export const SHOWN_IN_CHANNEL_SQL = `(
  i.parent_item_id IS NULL OR (i.flags_mask & ${String(ALSO_IN_CHANNEL_FLAG)}) != 0
  OR NOT EXISTS (
    SELECT 1 FROM containers c LEFT JOIN items p ON p.id = i.parent_item_id
    WHERE c.id = i.container_id
      AND (i.created_at < IFNULL(json_extract(c.meta_json, '$.completeFromMs'), 0)
        OR p.created_at >= IFNULL(json_extract(c.meta_json, '$.completeFromMs'), 0))))`;
