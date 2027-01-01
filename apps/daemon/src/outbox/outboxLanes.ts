/**
 * Files take long to upload, and WhatsApp may wait for an answer to a question of macOS, so both go
 * out next to everything else.
 */
export type OutboxLane = "with_files" | "whatsapp" | "without_files";

const IS_WHATSAPP_SQL = `account_id LIKE 'whatsapp:%'`;

const HAS_FILES_SQL = `(kind IN ('chat_message', 'chat_thread_reply')
  AND coalesce(json_array_length(payload_json, '$.attachments'), 0) > 0)`;

/** Leaves the messages of the other lane out of an outbox query. */
export function inLaneSql(lane: OutboxLane | undefined): string {
  if (lane === undefined) return "";
  if (lane === "whatsapp") return `AND ${IS_WHATSAPP_SQL}`;
  const hasFiles = lane === "with_files" ? HAS_FILES_SQL : `NOT ${HAS_FILES_SQL}`;
  return `AND NOT ${IS_WHATSAPP_SQL} AND ${hasFiles}`;
}

/** Names the message that was written as one, for each of the parts it goes out in. */
const wholeMessageSql = (row: string) => `coalesce(${row}.payload_json ->> '$.partOf', ${row}.id)`;

/** When a message was written, or sent again. Its parts count as written with the first one. */
const writtenAtSql = (row: string) =>
  `coalesce((SELECT whole.created_at FROM outbox whole WHERE whole.id = ${row}.payload_json ->> '$.partOf'),
    ${row}.created_at)`;

/** Whether a part of the same message that comes before this one is in one of these states. */
const followsPartSql = (row: string, states: string) => `(${row}.payload_json ->> '$.partOf'
  IS NOT NULL AND EXISTS (
    SELECT 1 FROM outbox part
    WHERE ${wholeMessageSql("part")} = ${row}.payload_json ->> '$.partOf'
      AND coalesce(part.payload_json ->> '$.place', 0) < ${row}.payload_json ->> '$.place'
      AND part.state IN (${states})))`;

const MOVING_STATES = `'pending_undo', 'dispatching'`;
const STUCK_STATES = `'failed', 'uncertain', 'staged_no_send'`;

/** Whether a message cannot go out yet because of a part before it. */
export const isBehindStuckPartSql = (row: string) => followsPartSql(row, STUCK_STATES);

/** Whether a message can only go out once the person did something about a part before it. */
export const isBehindUnsentPartSql = (row: string) =>
  followsPartSql(row, `'failed', 'staged_no_send'`);

/**
 * Has a chat message wait for the ones written before it in the same conversation. Those that still
 * have to be looked at are left out: `waitWithConversation` decides whether it waits for them. A
 * part of a message waits until those before it went out or were discarded, and holds up no other
 * message while one of them is stuck.
 */
export const IN_ORDER_SQL = `AND NOT EXISTS (
  SELECT 1 FROM outbox earlier
  WHERE earlier.state IN (${MOVING_STATES})
    AND earlier.payload_json ->> '$.newestSeenAt' IS NULL
    AND earlier.account_id = outbox.account_id
    AND earlier.payload_json ->> '$.channelId' = outbox.payload_json ->> '$.channelId'
    AND earlier.payload_json ->> '$.parentId' IS outbox.payload_json ->> '$.parentId'
    AND ${wholeMessageSql("earlier")} <> ${wholeMessageSql("outbox")}
    AND (${writtenAtSql("earlier")}, earlier.rowid) < (${writtenAtSql("outbox")}, outbox.rowid)
    AND NOT ${isBehindStuckPartSql("earlier")})
  AND NOT ${followsPartSql("outbox", `${MOVING_STATES}, ${STUCK_STATES}`)}`;
