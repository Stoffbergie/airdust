/** Files take long to upload, so messages with files go out next to everything else. */
export type OutboxLane = "with_files" | "without_files";

const HAS_FILES_SQL = `(kind IN ('chat_message', 'chat_thread_reply')
  AND coalesce(json_array_length(payload_json, '$.attachments'), 0) > 0)`;

/** Leaves the messages of the other lane out of an outbox query. */
export function inLaneSql(lane: OutboxLane | undefined): string {
  if (lane === undefined) return "";
  return lane === "with_files" ? `AND ${HAS_FILES_SQL}` : `AND NOT ${HAS_FILES_SQL}`;
}

/**
 * Has a chat message wait for the ones written before it in the same conversation. Those that still
 * have to be looked at are left out: `waitWithConversation` decides whether it waits for them.
 */
export const IN_ORDER_SQL = `AND NOT EXISTS (
  SELECT 1 FROM outbox earlier
  WHERE earlier.state IN ('pending_undo', 'dispatching')
    AND earlier.payload_json ->> '$.newestSeenAt' IS NULL
    AND earlier.account_id = outbox.account_id
    AND earlier.payload_json ->> '$.channelId' = outbox.payload_json ->> '$.channelId'
    AND earlier.payload_json ->> '$.parentId' IS outbox.payload_json ->> '$.parentId'
    AND (earlier.created_at, earlier.rowid) < (outbox.created_at, outbox.rowid))`;
