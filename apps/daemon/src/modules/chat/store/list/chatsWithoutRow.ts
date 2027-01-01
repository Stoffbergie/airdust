import type { StoreDb } from "../../../../store/StoreDb.ts";
import { buildChatFileNamesSql } from "../../messages/chatFileNames.ts";
import { COMES_TO_INBOX_SQL, WOULD_COME_IN_NOW_SQL } from "./chatNotify.ts";
import { IS_GROUP_SQL } from "./groupChat.ts";
import { REPEATED_CHATS_SQL } from "./repeatedChats.ts";
import { DELETED_FLAG, SELF_FLAG } from "./shownInChannel.ts";
import { IS_TOPIC_LAST_MESSAGE_SQL } from "./teamsListedText.ts";

/** What the id of the inbox row of a chat starts with. */
export const CHAT_INBOX_PREFIX = "chat-inbox:";

/**
 * SQL that is true for a channel `c` without an inbox row that the list shows all the same: one
 * that the person wrote in. Every other channel shows once something comes in from it.
 */
const IS_LISTED_CHANNEL_SQL = `EXISTS (SELECT 1 FROM items own
  WHERE own.container_id = c.id
    AND (own.flags_mask & ${String(DELETED_FLAG | SELF_FLAG)}) = ${String(SELF_FLAG)})`;

/** SQL for when the app of chat `c` was connected. */
const CONNECTED_MS_SQL = `IFNULL((SELECT CAST(s.config_json AS INTEGER) FROM source_settings s
  WHERE s.id = 'chat_zero_watermark:' || c.source), 0)`;

/** SQL that is true for a message `i` that moves chat `c` up the list. */
const COUNTS_SQL = `IIF(i.created_at <= ${CONNECTED_MS_SQL},
  ${WOULD_COME_IN_NOW_SQL}, ${COMES_TO_INBOX_SQL})`;

const WRITTEN_BY_OTHERS_SQL = `i.container_id = c.id
  AND (i.flags_mask & ${String(DELETED_FLAG | SELF_FLAG)}) = 0`;

/** SQL that is true for a message `i` of someone else that moves chat `c` up the list. */
export const MOVES_CHAT_SQL = `${WRITTEN_BY_OTHERS_SQL} AND ${COUNTS_SQL}`;

const WRITTEN_BY_PERSON_SQL = `i.container_id = c.id
  AND (i.flags_mask & ${String(DELETED_FLAG | SELF_FLAG)}) = ${String(SELF_FLAG)}`;

/**
 * The message that a chat `c` without an inbox row shows: the newest that came in, or else the
 * newest of the person, or else the first one there is. So talk that does not come in leaves the
 * chat in its place.
 */
const SHOWN_MESSAGE_SQL = `COALESCE(
  (SELECT i.rowid FROM items i WHERE ${MOVES_CHAT_SQL}
   ORDER BY i.created_at DESC LIMIT 1),
  (SELECT i.rowid FROM items i WHERE ${WRITTEN_BY_PERSON_SQL} ORDER BY i.created_at DESC LIMIT 1),
  (SELECT i.rowid FROM items i WHERE ${WRITTEN_BY_OTHERS_SQL} ORDER BY i.created_at LIMIT 1))`;

const IS_OWN_SQL = `(m.flags_mask & ${String(SELF_FLAG)}) != 0`;
const IS_DIRECT_SQL = `(c.kind = 'dm' AND NOT ${IS_GROUP_SQL})`;

/** What the app's own list says of a chat of which no message is stored. */
const LISTED_TEXT_SQL = `IIF(${IS_TOPIC_LAST_MESSAGE_SQL}, c.topic, '')`;
const LISTED_MS_SQL = `IFNULL(c.meta_json ->> '$.latestMs', 0)`;

/**
 * Chats that never had an inbox row, as settled rows of the inbox. One that shows what the person
 * wrote came in just before that, so that it shows as their answer.
 */
const ANY_CHAT_WITHOUT_ROW_SQL = `SELECT 'chat-inbox:' || c.id AS id, c.account_id,
    c.workspace_name AS account_label, c.source, 'channel' AS kind,
    IFNULL(m.id, c.id) AS target_id, IFNULL(m.parent_item_id, c.id) AS thread_id,
    c.id AS channel_id, NULL AS calendar_day, NULL AS calendar_day_num, NULL AS draft_ref,
    NULL AS agent_client,
    IIF(m.id IS NULL OR ${IS_OWN_SQL} OR ${IS_DIRECT_SQL}, c.name, m.sender_name) AS sender,
    IIF(c.kind = 'dm', c.name, '#' || c.name) AS title,
    IIF(m.id IS NULL, ${LISTED_TEXT_SQL},
      substr(COALESCE(NULLIF(m.snippet, ''), ${buildChatFileNamesSql("m.id")}, ''), 1, 180)
    ) AS snippet,
    strftime('%H:%M', IFNULL(m.created_at, ${LISTED_MS_SQL}) / 1000, 'unixepoch') AS time_label,
    'Earlier' AS group_label,
    IIF(m.id IS NULL, ${LISTED_MS_SQL}, m.created_at - (${IS_OWN_SQL})) AS arrived_at,
    NULL AS event_start_at,
    IIF(m.id IS NULL OR ${IS_OWN_SQL}, e.initials, m.sender_initials) AS initials,
    IIF(m.id IS NULL OR ${IS_OWN_SQL}, e.tint, m.sender_tint) AS tint,
    NULL AS avatar_url, 'settled' AS state, 0 AS unread, 0 AS flagged, NULL AS overlap_cue,
    0 AS rev
  FROM containers c
  LEFT JOIN identity_endpoints e ON e.dm_id = c.id AND e.account_id = c.account_id
  LEFT JOIN items m ON m.rowid = ${SHOWN_MESSAGE_SQL}
  WHERE c.kind IN ('dm', 'channel') AND c.is_included = 1
    AND NOT EXISTS (SELECT 1 FROM inbox_items n WHERE n.id = 'chat-inbox:' || c.id)
    AND c.id NOT IN (${REPEATED_CHATS_SQL})`;

/** Those of them that the list shows. */
export const CHATS_WITHOUT_ROW_SQL = `${ANY_CHAT_WITHOUT_ROW_SQL}
  AND (c.kind = 'dm' OR ${IS_LISTED_CHANNEL_SQL})`;

/** The one chat `c` of which the id of its inbox row is a parameter, also when it is not listed. */
export const ONE_CHAT_WITHOUT_ROW_SQL = `${ANY_CHAT_WITHOUT_ROW_SQL}
  AND c.id = substr(?, ${String(CHAT_INBOX_PREFIX.length + 1)})`;

const STORED_COLUMNS = `id, account_id, account_label, source, kind, target_id, thread_id, channel_id, sender, title,
  snippet, time_label, group_label, initials, tint, state, unread, flagged`;

/**
 * A chat of which no message is stored yet came in just before the newest, so that this one still
 * comes in.
 */
const STORED_ARRIVAL_SQL = `IIF(target_id = channel_id, MAX(0, arrived_at - 1), arrived_at)`;

/** Gives a chat that never had an inbox row a settled one, so that it can be moved or marked. */
export function storeMissingChatRow(store: StoreDb, inboxId: string): void {
  if (!inboxId.startsWith(CHAT_INBOX_PREFIX)) return;
  store.db
    .prepare(
      `INSERT INTO inbox_items(${STORED_COLUMNS}, arrived_at)
       SELECT ${STORED_COLUMNS}, ${STORED_ARRIVAL_SQL} FROM (${ONE_CHAT_WITHOUT_ROW_SQL})`,
    )
    .run(inboxId);
}
