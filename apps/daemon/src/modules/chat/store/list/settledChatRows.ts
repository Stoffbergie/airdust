import { QUIET_CHAT_SOURCES_SQL } from "../../../accounts/store/SourceSwitches.ts";
import { buildChatFileNamesSql } from "../../messages/chatFileNames.ts";
import { DM_READ_UP_TO_SQL, SETTLED_UP_TO_SQL } from "./ChatListQuery.ts";
import { COMES_TO_INBOX_SQL } from "./chatNotify.ts";
import { CONNECTED_MS_SQL } from "./chatsWithoutRow.ts";
import {
  DELETED_FLAG,
  HAS_QUOTED_THREADS_SQL,
  IS_THREAD_REPLY_SQL,
  READ_FLAG,
  SELF_FLAG,
} from "./shownInChannel.ts";

/** SQL that is true for a message `i` of someone else that chat `c` itself shows. */
const IS_SAID_BY_OTHERS_SQL = `(i.container_id = c.id
  AND (i.flags_mask & ${String(DELETED_FLAG | SELF_FLAG)}) = 0
  AND (NOT ${IS_THREAD_REPLY_SQL} OR ${HAS_QUOTED_THREADS_SQL}))`;

/**
 * Has settled rows of the inbox show the newest message of their chat, also when that one did not
 * come into the inbox. An answer of the person goes before it where it is newer.
 */
export function buildNewestMessageRows(rowsFrom: string): string {
  return `SELECT r.id, r.account_id, r.account_label, r.source, r.kind, r.channel_id,
      r.calendar_day, r.calendar_day_num, r.draft_ref, r.agent_client, r.title, r.time_label,
      r.group_label, r.event_start_at, 'settled' AS state, r.unread, r.flagged, r.overlap_cue, r.rev,
      IFNULL(newest.id, r.target_id) AS target_id,
      IIF(newest.id IS NULL, r.thread_id, IFNULL(newest.parent_item_id, c.id)) AS thread_id,
      IFNULL(newest.created_at, r.arrived_at) AS arrived_at,
      IFNULL(newest.sender_name, r.sender) AS sender,
      IIF(newest.id IS NULL, r.snippet, substr(COALESCE(
        NULLIF(newest.snippet, ''), ${buildChatFileNamesSql("newest.id")}, ''), 1, 180)) AS snippet,
      IIF(newest.id IS NULL, r.initials, newest.sender_initials) AS initials,
      IIF(newest.id IS NULL, r.tint, newest.sender_tint) AS tint,
      IIF(newest.id IS NULL, r.avatar_url, NULL) AS avatar_url
    FROM (${rowsFrom}) r JOIN containers c ON c.id = r.channel_id
    LEFT JOIN items newest ON newest.rowid = (
      SELECT i.rowid FROM items i WHERE ${IS_SAID_BY_OTHERS_SQL} AND i.created_at > r.arrived_at
      ORDER BY i.created_at DESC LIMIT 1)`;
}

/**
 * SQL for what is unread in the chat of settled row `row`: 2 when any of it should have come into
 * the inbox, 1 when it is only what the person keeps out, and otherwise NULL.
 */
export const UNREAD_IN_SETTLED_SQL = `(SELECT MAX(
    IIF(i.created_at > ${CONNECTED_MS_SQL} AND ${COMES_TO_INBOX_SQL}
      AND c.source NOT IN (${QUIET_CHAT_SOURCES_SQL}), 2, 1))
  FROM containers c LEFT JOIN inbox_items n ON n.id = 'chat-inbox:' || c.id
  JOIN items i ON ${IS_SAID_BY_OTHERS_SQL}
  WHERE c.id = row.channel_id AND (i.flags_mask & ${String(READ_FLAG)}) = 0
    AND i.created_at > MAX(${DM_READ_UP_TO_SQL}, IFNULL(${SETTLED_UP_TO_SQL}, 0)))`;
