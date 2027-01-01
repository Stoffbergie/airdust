/** What goes out one after another: the messages of one account, or those of them with files. */
export interface OutboxLane {
  readonly accountId: string;
  /** Files take long to upload, so messages with files go out next to the others. */
  readonly hasFiles: boolean;
}

/** SQL for whether a message goes out next to the others. WhatsApp does one thing at a time. */
export const HAS_FILES_SQL = `(kind IN ('chat_message', 'chat_thread_reply') AND account_id NOT LIKE 'whatsapp:%'
  AND coalesce(json_array_length(payload_json, '$.attachments'), 0) > 0)`;

/** Keeps an outbox query to one lane. Its parameters are the account and whether there are files. */
export const IN_LANE_SQL = `AND account_id = ? AND ${HAS_FILES_SQL} = ?`;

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

/** How long the next message in a conversation waits for one that may not have arrived. */
export const WAIT_FOR_DOUBT_MS = 30_000;

/** Whether it is still being looked for, so that the next one does not come before it. */
const isJustInDoubtSql = (row: string) => `(${row}.state = 'uncertain'
  AND ${row}.account_id NOT LIKE 'whatsapp:%'
  AND ${row}.updated_at > unixepoch('subsec') * 1000 - ${String(WAIT_FOR_DOUBT_MS)})`;

const MOVING_STATES = `'pending_undo', 'dispatching'`;
const STUCK_STATES = `'failed', 'uncertain', 'staged_no_send'`;

/** Whether a message cannot go out yet because of a part before it. */
export const isBehindStuckPartSql = (row: string) => followsPartSql(row, STUCK_STATES);

/** Whether a message can only go out once the person did something about a part before it. */
export const isBehindUnsentPartSql = (row: string) =>
  followsPartSql(row, `'failed', 'staged_no_send'`);

const isSameChatSql = (a: string, b: string) => `${a}.account_id = ${b}.account_id
    AND ${a}.payload_json ->> '$.channelId' = ${b}.payload_json ->> '$.channelId'
    AND ${a}.payload_json ->> '$.parentId' IS ${b}.payload_json ->> '$.parentId'`;

const isWrittenBeforeSql = (a: string, b: string) =>
  `(${writtenAtSql(a)}, ${a}.rowid) < (${writtenAtSql(b)}, ${b}.rowid)`;

/** Whether a message written later in the same conversation is out, so this one comes too late. */
export const IS_OVERTAKEN_SQL = `EXISTS (
  SELECT 1 FROM outbox later
  WHERE later.state IN ('dispatching', 'confirmed', 'uncertain')
    AND ${isSameChatSql("later", "outbox")} AND ${isWrittenBeforeSql("outbox", "later")})`;

/**
 * Has a chat message wait for the ones written before it in the same conversation. Those that still
 * have to be looked at are left out: `waitWithConversation` decides whether it waits for them. A
 * message that is being looked for holds up the next one for a moment, as it may go out again. A
 * part of a message waits until those before it went out or were discarded, and holds up no other
 * message while one of them is stuck.
 */
export const IN_ORDER_SQL = `AND NOT EXISTS (
  SELECT 1 FROM outbox earlier
  WHERE (earlier.state IN (${MOVING_STATES}) OR ${isJustInDoubtSql("earlier")})
    AND earlier.payload_json ->> '$.newestSeenAt' IS NULL
    AND ${isSameChatSql("earlier", "outbox")}
    AND ${wholeMessageSql("earlier")} <> ${wholeMessageSql("outbox")}
    AND ${isWrittenBeforeSql("earlier", "outbox")}
    AND NOT ${isBehindStuckPartSql("earlier")})
  AND NOT ${followsPartSql("outbox", `${MOVING_STATES}, ${STUCK_STATES}`)}`;
