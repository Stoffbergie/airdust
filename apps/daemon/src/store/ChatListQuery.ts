import type { DatabaseSync } from "node:sqlite";

import type {
  AvatarTint,
  ChatChannelView,
  DirectMessageView,
  ChatSourceId,
} from "@airdust/contracts";

import { buildChatFileNamesSql } from "../adapters/chatFileNames.ts";
import { isBotPersonKey } from "./chatAuthorId.ts";
import { queryGroupAvatars } from "./chatAvatars.ts";
import { readUnsentState, WITH_UNSENT_SQL } from "./chatDelivery.ts";
import { COMES_TO_INBOX_SQL } from "./chatNotify.ts";
import { type ChatClock, formatChatActivityTime } from "./chatTimeLabels.ts";
import { IS_GROUP_SQL } from "./groupChat.ts";
import { readPersonPresence } from "./peoplePresence.ts";
import { type FindPictureUrl, findPicturesFor } from "./personPictures.ts";
import { filterByIds, sqlAll, sqlGet } from "./queryRows.ts";
import { REPEATED_CHATS_SQL } from "./repeatedChats.ts";
import {
  DELETED_FLAG,
  HAS_QUOTED_THREADS_SQL,
  IS_THREAD_REPLY_SQL,
  READ_FLAG,
} from "./shownInChannel.ts";
import { isUnnamedChat } from "./unnamedChat.ts";

/** Marks the person behind a chat who is not in the address book of the app. */
export const UNSAVED_PERSON_KIND = "whatsapp_unsaved";

const NEVER_READ_MS = Number.MAX_SAFE_INTEGER;

export const IS_MENTION_SQL = `(i.flags_mask & 24) = 16`;

const NEWEST_MENTION_SQL = `SELECT i.rowid AS row, i.created_at FROM items i
  WHERE i.container_id = c.id AND ${IS_MENTION_SQL} ORDER BY i.created_at DESC LIMIT 1`;

const NEWEST_UNSENT_SQL = `${WITH_UNSENT_SQL} SELECT unsent.row, unsent.created_at FROM unsent
  WHERE unsent.container_id = c.id ORDER BY unsent.created_at DESC, unsent.row DESC LIMIT 1`;

const LAST_OWN_MS_SQL = `(SELECT max(i.created_at) FROM items i
  WHERE i.container_id = c.id AND (i.flags_mask & 8) != 0 AND i.id NOT LIKE 'msg-local-%')`;

/** Moment up to which a conversation was read, as `chatReadUpToMs` tells it. */
const READ_UP_TO_SQL = `COALESCE(
  MAX(IFNULL(c.meta_json ->> '$.providerReadMs', c.meta_json ->> '$.localReadMs'),
      IFNULL(c.meta_json ->> '$.localReadMs', c.meta_json ->> '$.providerReadMs')),
  c.meta_json ->> '$.assumedReadMs', ${String(NEVER_READ_MS)})`;

/** Moment up to which the mentions of a conversation were settled in the inbox. */
export const SETTLED_UP_TO_SQL = `MAX(IFNULL(c.meta_json ->> '$.inboxPutAwayMs', 0),
  IIF(n.state NOT IN ('open', 'snoozed'), n.arrived_at, 0))`;

/**
 * SQL that is true for a mention `i` in conversation `c`, with inbox row `n`, that is unread. A
 * reply is unread until it is marked read, the rest until the person has read up to it.
 */
export const IS_UNREAD_SQL = `CASE
  WHEN n.target_id = i.id AND n.unread = 0 THEN 0
  WHEN i.created_at <= ${SETTLED_UP_TO_SQL} THEN 0
  WHEN n.target_id = i.id THEN 1
  WHEN (i.flags_mask & ${String(READ_FLAG)}) != 0 THEN 0
  ELSE ${IS_THREAD_REPLY_SQL} OR i.created_at > ${READ_UP_TO_SQL} END`;

/** Unread mentions of the user in conversation `c`. */
const UNREAD_MENTIONS_SQL = `(SELECT count(*) FROM items i
    LEFT JOIN inbox_items n ON n.id = 'chat-inbox:' || c.id
    WHERE i.container_id = c.id AND ${IS_MENTION_SQL} AND ${IS_UNREAD_SQL})`;

/** SQL that is true for an unread message `i` of someone else that came into the inbox. */
const IS_UNREAD_ARRIVAL_SQL = `(i.flags_mask & ${String(DELETED_FLAG | 8)}) = 0 AND ${COMES_TO_INBOX_SQL} AND ${IS_UNREAD_SQL}
  AND (${IS_THREAD_REPLY_SQL} OR i.created_at > IFNULL(c.meta_json ->> '$.inboxReadMs', 0))`;

/**
 * What is unread for the user in channel `c`: the mentions, and while its inbox row is unread every
 * unread message that came into the inbox, at least one.
 */
const UNREAD_FOR_USER_SQL = `IFNULL((
  SELECT MAX(1, (SELECT count(*) FROM items i
    WHERE i.container_id = c.id AND i.created_at > ${SETTLED_UP_TO_SQL}
      AND ((${IS_MENTION_SQL} AND ${IS_UNREAD_SQL}) OR (${IS_UNREAD_ARRIVAL_SQL}))))
  FROM inbox_items n
  WHERE n.id = 'chat-inbox:' || c.id AND n.unread = 1 AND n.state IN ('open', 'snoozed')),
  ${UNREAD_MENTIONS_SQL})`;

/**
 * Moment up to which direct message `c`, with inbox row `n`, was read, there or in the inbox. A row
 * that shows a thread says nothing about the messages outside it.
 */
export const DM_READ_UP_TO_SQL = `MAX(${READ_UP_TO_SQL}, IFNULL(c.meta_json ->> '$.inboxReadMs', 0),
  IIF(n.thread_id = c.id AND (n.unread = 0 OR n.state NOT IN ('open', 'snoozed')), n.arrived_at, 0))`;

/**
 * The replies `i` of direct message `c`, with inbox row `n`, that nobody read. Only where threads
 * are made of quotes: the mask leaves out own replies, read ones and those also in the channel.
 */
const UNREAD_QUOTED_REPLIES_SQL = `FROM items i
  WHERE ${HAS_QUOTED_THREADS_SQL} AND i.container_id = c.id
    AND i.parent_item_id IS NOT NULL AND (i.flags_mask & 648) = 0
    AND i.created_at > ${SETTLED_UP_TO_SQL} AND NOT (n.target_id IS i.id AND n.unread = 0)`;

/**
 * The thread with the newest unread reply of direct message `c`, with inbox row `n`. That row can
 * have been marked unread for a reply that was read before.
 */
const UNREAD_THREAD_SQL = `IIF(${HAS_QUOTED_THREADS_SQL} AND n.unread = 1 AND n.thread_id != c.id
    AND n.state IN ('open', 'snoozed')
    AND NOT EXISTS (SELECT 1 ${UNREAD_QUOTED_REPLIES_SQL} AND i.created_at > n.arrived_at),
  n.thread_id,
  (SELECT i.parent_item_id ${UNREAD_QUOTED_REPLIES_SQL} ORDER BY i.created_at DESC LIMIT 1))`;

/**
 * Unread messages of direct message `c`. At least one while its inbox row is unread or a newer
 * message is not downloaded yet. The stored count is for a chat that was never synced.
 */
const DM_UNREAD_SQL = `MAX(
  IIF(n.unread = 1 AND (n.thread_id = c.id OR ${HAS_QUOTED_THREADS_SQL}) AND n.state IN ('open', 'snoozed'), 1, 0),
  IIF(c.meta_json ->> '$.undownloadedMs' > ${DM_READ_UP_TO_SQL}, 1, 0),
  IIF(c.meta_json ->> '$.assumedReadMs' IS NULL, c.unread_count, (
    SELECT count(*) FROM items i
    WHERE i.container_id = c.id AND i.parent_item_id IS NULL
      AND (i.flags_mask & ${String(READ_FLAG | 8)}) = 0
      AND i.created_at > ${DM_READ_UP_TO_SQL}) + (SELECT count(*) ${UNREAD_QUOTED_REPLIES_SQL})))`;

/** What the last message `m` of a chat says, or the names of its files. */
export const LAST_TEXT_SQL = `COALESCE(NULLIF(m.snippet, ''),
  ${buildChatFileNamesSql("m.id")}, '')`;

/** Columns with the last message `m` of a chat. */
export const LAST_MESSAGE_COLUMNS_SQL = `m.created_at AS last_ms, m.sender_name AS last_sender,
  (m.flags_mask & 8) != 0 AS last_is_own,
  ${LAST_TEXT_SQL} AS last_text`;

/** What `LAST_MESSAGE_COLUMNS_SQL` reads. */
export interface LastMessageRow {
  readonly last_ms: number | null;
  readonly last_sender: string | null;
  readonly last_is_own: number | null;
  readonly last_text: string;
}

/** The part of a name that small text uses for someone. */
export function readFirstName(name: string): string {
  const [first = name] = name.split(" ");
  return name.includes(",") || first.endsWith(".") ? name : first;
}

/** Shows the last message of a chat in one line. */
function describeLastMessage(row: LastMessageRow, namesSender: boolean): string {
  if (row.last_is_own === 1) return `You: ${row.last_text}`;
  return namesSender ? `${readFirstName(row.last_sender ?? "")}: ${row.last_text}` : row.last_text;
}

interface ListedChatRow extends LastMessageRow {
  readonly unsent_waits: number | null;
  readonly is_repeated: number;
}

const CHAT_FLAGS_SQL = `(${WITH_UNSENT_SQL} SELECT min(is_waiting) FROM unsent
          WHERE unsent.container_id = c.id) AS unsent_waits,
  c.id IN (${REPEATED_CHATS_SQL}) AS is_repeated`;

function readChatFlags(row: ListedChatRow) {
  return { unsent: readUnsentState(row.unsent_waits), isRepeated: row.is_repeated === 1 };
}

/** Reads the chat channels across Teams and Slack, all of them or only those with certain ids. */
export function queryChatChannels(
  db: DatabaseSync,
  clock: ChatClock,
  chatIds?: ReadonlyArray<string>,
): Array<ChatChannelView> {
  const filter = filterByIds("c.id", chatIds);
  const rows = sqlAll<
    ListedChatRow & {
      readonly id: string;
      readonly account_id: string;
      readonly source: string;
      readonly workspace_name: string;
      readonly name: string;
      readonly topic: string;
      readonly unread_count: number;
      readonly member_count: number;
      readonly unread_for_user: number;
      readonly last_own_ms: number | null;
    }
  >(
    db,
    `SELECT c.id, c.account_id, c.source, c.workspace_name, c.name, c.topic, c.unread_count,
            c.member_count, ${CHAT_FLAGS_SQL},
            ${UNREAD_FOR_USER_SQL} AS unread_for_user, ${LAST_OWN_MS_SQL} AS last_own_ms,
            ${LAST_MESSAGE_COLUMNS_SQL}
     FROM containers c
     JOIN accounts a ON a.id = c.account_id AND a.enabled = 1
     LEFT JOIN items m ON m.rowid = (
       SELECT row FROM (SELECT * FROM (${NEWEST_MENTION_SQL})
                        UNION ALL SELECT * FROM (${NEWEST_UNSENT_SQL}))
       ORDER BY created_at DESC LIMIT 1)
     WHERE c.kind = 'channel' AND c.is_included = 1 ${filter.sql}
     ORDER BY c.source ASC, c.name ASC`,
    ...filter.params,
  );
  return rows.map((r) => ({
    id: r.id,
    accountId: r.account_id,
    source: r.source as ChatSourceId,
    workspaceName: r.workspace_name,
    name: r.name,
    topic: r.topic,
    unread: r.unread_count,
    unreadForUser: r.unread_for_user,
    lastForUser:
      r.last_ms === null
        ? undefined
        : {
            atMs: r.last_ms,
            time: formatChatActivityTime(r.last_ms, clock),
            preview: describeLastMessage(r, true),
          },
    lastOwnAtMs: r.last_own_ms ?? undefined,
    ...readChatFlags(r),
    memberCount: r.member_count,
  }));
}

type DirectMessageSqlRow = ListedChatRow & {
  readonly id: string;
  readonly account_id: string;
  readonly source: string;
  readonly workspace_name: string;
  readonly name: string;
  readonly topic: string;
  readonly unread_count: number;
  readonly value_norm: string | null;
  readonly initials: string | null;
  readonly tint: string | null;
  readonly avatar_url: string | null;
  readonly presence: string | null;
  readonly is_bot: number;
  readonly last_activity_ms: number | null;
  readonly is_group: number | null;
  readonly person_kind: string | null;
};

function readDmPresence(row: DirectMessageSqlRow): DirectMessageView["presence"] {
  if (row.is_bot === 1 || isBotPersonKey(row.value_norm ?? "")) return "unknown";
  const livePresence = readPersonPresence(row.account_id, row.value_norm);
  return livePresence ?? ((row.presence ?? "unknown") as DirectMessageView["presence"]);
}

function readUnreadThread(db: DatabaseSync, chatId: string): string | undefined {
  const row = sqlGet<{ readonly thread_id: string | null }>(
    db,
    `SELECT ${UNREAD_THREAD_SQL} AS thread_id FROM containers c
     LEFT JOIN inbox_items n ON n.id = 'chat-inbox:' || c.id WHERE c.id = ?`,
    chatId,
  );
  return row?.thread_id ?? undefined;
}

function toDirectMessageView(
  db: DatabaseSync,
  clock: ChatClock,
  findPicture: FindPictureUrl,
  row: DirectMessageSqlRow,
): DirectMessageView {
  const isGroup = row.is_group === 1;
  return {
    id: row.id,
    accountId: row.account_id,
    source: row.source as ChatSourceId,
    workspaceName: row.workspace_name,
    name: row.name,
    isGroup,
    email: row.value_norm ?? undefined,
    initials: isUnnamedChat(row.name) ? "" : (row.initials ?? row.name.slice(0, 2).toUpperCase()),
    tint: (row.tint ?? "a") as AvatarTint,
    avatarUrl: row.avatar_url ?? findPicture(row.account_id, row.value_norm ?? ""),
    groupAvatars: isGroup ? queryGroupAvatars(db, row.id, findPicture) : undefined,
    lastMessage: {
      atMs: row.last_activity_ms ?? 0,
      time: formatChatActivityTime(row.last_activity_ms, clock),
      preview: row.last_ms === null ? row.topic : describeLastMessage(row, isGroup),
    },
    unread: row.unread_count,
    unreadThreadId: row.unread_count > 0 ? readUnreadThread(db, row.id) : undefined,
    ...readChatFlags(row),
    isUnsavedPerson: row.person_kind === UNSAVED_PERSON_KIND || undefined,
    presence: readDmPresence(row),
  };
}

/**
 * Reads direct message conversations joined with account-scoped identity presence, all of them or
 * only those with certain ids.
 */
export function queryDirectMessages(
  db: DatabaseSync,
  clock: ChatClock,
  chatIds?: ReadonlyArray<string>,
): Array<DirectMessageView> {
  const filter = filterByIds("c.id", chatIds);
  const rows = sqlAll<DirectMessageSqlRow>(
    db,
    `SELECT c.id, c.account_id, c.source, c.workspace_name, c.name, c.topic,
            ${DM_UNREAD_SQL} AS unread_count, e.value_norm, e.initials, e.tint, e.avatar_url, e.presence,
            COALESCE(p.is_bot, 0) AS is_bot,
            e.kind AS person_kind,
            ${IS_GROUP_SQL} AS is_group, ${LAST_MESSAGE_COLUMNS_SQL},
            COALESCE(m.created_at,
                     NULLIF(json_extract(c.meta_json, '$.latestMs'), 0)) AS last_activity_ms,
            ${CHAT_FLAGS_SQL}
     FROM containers c
     JOIN accounts a ON a.id = c.account_id AND a.enabled = 1
     LEFT JOIN inbox_items n ON n.id = 'chat-inbox:' || c.id
     LEFT JOIN identity_endpoints e ON e.dm_id = c.id AND e.account_id = c.account_id
     LEFT JOIN chat_people p ON p.account_id = c.account_id AND p.person_key = lower(e.value_norm)
     LEFT JOIN items m ON m.rowid = (
       SELECT i.rowid FROM items i WHERE i.container_id = c.id AND (i.flags_mask & 64) = 0
       ORDER BY i.created_at DESC LIMIT 1)
     WHERE c.kind = 'dm' AND c.is_included = 1 ${filter.sql}
     ORDER BY last_activity_ms DESC NULLS LAST, c.id ASC`,
    ...filter.params,
  );
  const findPicture = findPicturesFor(db, chatIds);
  return rows.map((row) => toDirectMessageView(db, clock, findPicture, row));
}
