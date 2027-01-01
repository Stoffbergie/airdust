import type { InboxTriageState } from "@airdust/contracts";

import { LAST_TEXT_SQL } from "../../chat/store/list/ChatListQuery.ts";
import { IS_GROUP_SQL } from "../../chat/store/list/groupChat.ts";
import { DELETED_FLAG, SELF_FLAG } from "../../chat/store/list/shownInChannel.ts";
import { WITH_UNSENT_SQL } from "../../chat/store/messages/chatDelivery.ts";
import { isBehindUnsentPartSql } from "../../outbox/outboxLanes.ts";
import { INBOX_PEER_COLUMNS_SQL } from "../../presence/store/peoplePresence.ts";

const SHOWN_LENGTH = 180;

/** A row of the inbox as these select it. */
export interface InboxRowSql {
  readonly id: string;
  readonly account_id: string;
  readonly account_label: string;
  readonly source: string;
  readonly kind: string;
  readonly target_id: string;
  readonly thread_id: string;
  readonly channel_id: string | null;
  readonly calendar_day: string | null;
  readonly calendar_day_num: number | null;
  readonly draft_ref: string | null;
  readonly agent_client: string | null;
  readonly sender: string;
  readonly sender_email: string | null;
  readonly title: string;
  readonly snippet: string;
  readonly time_label: string;
  readonly group_label: string;
  readonly arrived_at: number;
  readonly answered_arrived_at: number | null;
  readonly reacted_message_at: number | null;
  readonly event_start_at: number | null;
  readonly initials: string | null;
  readonly tint: string | null;
  readonly sender_avatar_url: string | null;
  readonly sender_subject_id: string;
  readonly peer_value: string | null;
  readonly peer_is_bot: number;
  readonly is_self: number;
  readonly is_direct: number;
  readonly is_voice: number;
  readonly unread: number;
  readonly flagged: number;
  readonly overlap_cue: string | null;
  readonly rev: number;
  readonly state: InboxTriageState;
  readonly snoozed_until: number | null;
  readonly woke_at: number | null;
}

/**
 * Joins `m`, what the person wrote last in the chat of inbox row `i` after the message the row is
 * for. An unread row keeps showing that message, unless it is put away or the person marked it
 * unread themself.
 */
export const JOIN_OWN_ANSWER_SQL = `LEFT JOIN items m ON m.rowid = (
  SELECT own.rowid FROM items own JOIN containers c ON c.id = own.container_id
  WHERE i.kind = 'channel' AND own.container_id = i.channel_id AND own.created_at > i.arrived_at
    AND (own.flags_mask & ${String(DELETED_FLAG | 8)}) = 8
    AND (i.unread = 0 OR i.state NOT IN ('open', 'snoozed') OR (c.meta_json ->> '$.keptUnreadAtMs' IS NOT NULL
      AND c.meta_json ->> '$.keptUnreadId' = i.target_id))
  ORDER BY own.created_at DESC LIMIT 1)`;

const IS_BEHIND_STUCK_PART_SQL = `EXISTS (SELECT 1 FROM outbox
  WHERE op_id = m.id AND state = 'pending_undo' AND ${isBehindUnsentPartSql("outbox")})`;

const ANSWER_LABEL_SQL = `CASE (${WITH_UNSENT_SQL} SELECT is_waiting FROM unsent WHERE unsent.row = m.rowid)
  WHEN 0 THEN 'Not sent: ' WHEN 1 THEN 'Waiting to send: '
  ELSE IIF(${IS_BEHIND_STUCK_PART_SQL}, 'Waiting to send: ', 'You: ') END`;

/** Where inbox row `i` leads: the thread of the answer `m`, or the chat itself outside a thread. */
export const SHOWN_THREAD_SQL = `IIF(m.rowid IS NULL, i.thread_id,
  IFNULL(m.parent_item_id, m.container_id))`;

/** Only a reaction brings in a chat message of the person's own. */
const IS_REACTION_SQL = `i.kind = 'channel' AND it.flags_mask & ${String(SELF_FLAG)}`;

/** The columns of inbox row `i` that go by the answer `m`, where there is one. */
const ANSWERED_COLUMNS_SQL = `IIF(m.rowid IS NULL, NULL, i.arrived_at) AS answered_arrived_at,
  ${SHOWN_THREAD_SQL} AS thread_id,
  IIF(m.rowid IS NULL, i.snippet,
    ${ANSWER_LABEL_SQL} || substr(${LAST_TEXT_SQL}, 1, ${String(SHOWN_LENGTH)})) AS snippet,
  IFNULL(m.created_at, i.arrived_at) AS arrived_at,
  IIF(m.rowid IS NULL AND ${IS_REACTION_SQL}, it.created_at, NULL) AS reacted_message_at`;

const STORED_COLUMNS_SQL = `NULL AS answered_arrived_at, i.thread_id, i.snippet, i.arrived_at,
  IIF(${IS_REACTION_SQL}, it.created_at, NULL) AS reacted_message_at`;

/** Who inbox row `i` with message `it` is from, which for a reaction is who reacted. */
const SENDER_SUBJECT_SQL = `IIF(${IS_REACTION_SQL},
  (SELECT c.meta_json ->> '$.reaction.by' FROM containers c WHERE c.id = i.channel_id),
  it.sender_subject_id)`;

/** SQL that is true for an inbox row `i` of a chat with one person. */
const IS_DIRECT_SQL = `i.kind = 'channel' AND EXISTS (SELECT 1 FROM containers c
  WHERE c.id = i.channel_id AND c.kind = 'dm' AND NOT ${IS_GROUP_SQL})`;

/** Selects rows from the inbox, or from another query `i` that has the same columns. */
export function buildInboxSelect(
  followsOwnAnswers: boolean,
  rowsFrom: string = "inbox_items",
): string {
  return `
  SELECT i.id, i.account_id, i.account_label, i.source, i.kind, i.target_id,
         ${followsOwnAnswers ? ANSWERED_COLUMNS_SQL : STORED_COLUMNS_SQL},
         i.channel_id, i.calendar_day, i.calendar_day_num, i.draft_ref, i.agent_client, i.sender,
         it.sender_email, COALESCE(${SENDER_SUBJECT_SQL}, '') AS sender_subject_id,
         ${INBOX_PEER_COLUMNS_SQL},
         i.kind != 'channel' AND COALESCE(it.flags_mask & 8, 0) != 0 AS is_self,
         ${IS_DIRECT_SQL} AS is_direct,
         i.kind = 'channel' AND EXISTS (SELECT 1 FROM voice_texts v
           JOIN items said ON said.id = v.item_id AND said.snippet = ''
           WHERE v.item_id = ${followsOwnAnswers ? "IFNULL(m.id, i.target_id)" : "i.target_id"}
             AND v.text != '') AS is_voice,
         i.title, i.time_label, i.group_label, i.event_start_at,
         i.initials, i.tint, i.avatar_url AS sender_avatar_url, i.unread, i.flagged, i.overlap_cue, i.rev, i.state,
         t.snoozed_until, t.woke_at
  FROM ${rowsFrom} i LEFT JOIN local_triage_intent t ON t.inbox_id = i.id
  LEFT JOIN items it ON it.id = i.target_id AND it.account_id = i.account_id
  ${followsOwnAnswers ? JOIN_OWN_ANSWER_SQL : ""}`;
}

/** Selects the rows as the window shows them, where a chat goes by the last answer in it. */
export const SHOWN_SELECT = buildInboxSelect(true);
/** Selects the rows by the message each is for. */
export const STORED_SELECT = buildInboxSelect(false);
