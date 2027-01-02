import type { DatabaseSync } from "node:sqlite";

import { sqlAll } from "../../../../store/queryRows.ts";
import { buildChatFileNamesSql } from "../../messages/chatFileNames.ts";
import { DM_READ_UP_TO_SQL, SETTLED_UP_TO_SQL } from "./ChatListQuery.ts";
import { MOVES_CHAT_SQL } from "./chatsWithoutRow.ts";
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

/** The newest message that moves chat `c` and came after the one that its inbox row `r` is for. */
const selectNewestMessage = (column: string) => `(
      SELECT i.${column} FROM items i WHERE ${MOVES_CHAT_SQL} AND i.created_at > r.arrived_at
      ORDER BY i.created_at DESC LIMIT 1)`;

/** Reads when the newest message came in some open chats, where their inbox row is for an older one. */
export function readNewestArrivals(
  db: DatabaseSync,
  rowIds: ReadonlyArray<string>,
): ReadonlyMap<string, number> {
  const rows = sqlAll<{ readonly id: string; readonly newest_ms: number | null }>(
    db,
    `SELECT r.id, ${selectNewestMessage("created_at")} AS newest_ms
     FROM inbox_items r JOIN containers c ON c.id = r.channel_id
     WHERE r.kind = 'channel' AND r.id IN (SELECT value FROM json_each(?))`,
    JSON.stringify(rowIds),
  );
  return new Map(
    rows.flatMap(({ id, newest_ms: newestMs }) => (newestMs === null ? [] : [[id, newestMs]])),
  );
}

/** Finds the open chats in which something newer than their inbox row stays unread once settled. */
export function findUnreadOnceSettled(
  db: DatabaseSync,
  rowIds: ReadonlyArray<string>,
): ReadonlySet<string> {
  const rows = sqlAll<{ readonly id: string }>(
    db,
    `SELECT n.id FROM inbox_items n JOIN containers c ON c.id = n.channel_id
     WHERE n.kind = 'channel' AND n.id IN (SELECT value FROM json_each(?))
       AND EXISTS (SELECT 1 FROM items i WHERE ${IS_SAID_BY_OTHERS_SQL}
         AND (i.flags_mask & ${String(READ_FLAG)}) = 0
         AND i.created_at > MAX(${DM_READ_UP_TO_SQL}, IFNULL(${SETTLED_UP_TO_SQL}, 0), n.arrived_at))`,
    JSON.stringify(rowIds),
  );
  return new Set(rows.map(({ id }) => id));
}

/**
 * Has settled rows of the inbox show the newest message that comes in from their chat, also when it
 * was read elsewhere and never opened a row. Talk that the person keeps out moves nothing, and
 * their own answer goes before it where it is newer.
 */
export function buildNewestMessageRows(rowsFrom: string): string {
  return `SELECT r.id, r.account_id, r.account_label, r.source, r.kind, r.channel_id,
      r.calendar_day, r.calendar_day_num, r.draft_ref, r.agent_client, r.title, r.time_label,
      r.group_label, r.event_start_at, IIF(r.state = 'archived', 'archived', 'settled') AS state, r.unread,
      r.flagged, r.overlap_cue, r.rev,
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
    LEFT JOIN items newest ON newest.rowid = ${selectNewestMessage("rowid")}`;
}

/**
 * SQL that is true when something is unread in the chat of settled row `row`. In one that was
 * settled while its flag kept its place, only what was written after that counts.
 */
export const IS_UNREAD_IN_SETTLED_SQL = `EXISTS (SELECT 1
  FROM containers c LEFT JOIN inbox_items n ON n.id = 'chat-inbox:' || c.id
  LEFT JOIN local_triage_intent t ON t.inbox_id = n.id
  JOIN items i ON ${IS_SAID_BY_OTHERS_SQL}
  WHERE c.id = row.channel_id AND (i.flags_mask & ${String(READ_FLAG)}) = 0
    AND i.created_at > MAX(${DM_READ_UP_TO_SQL}, IFNULL(${SETTLED_UP_TO_SQL}, 0),
      IFNULL(t.settled_at, 0)))`;
