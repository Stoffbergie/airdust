import type { DatabaseSync } from "node:sqlite";

import type { AvatarTint, ChatMessageView } from "@airdust/contracts";

import { readAuthorApp, readAuthorId } from "./chatAuthorId.ts";
import { type ChatSenderRow, queryReplierAvatars, readSenderAvatarUrl } from "./chatAvatars.ts";
import { createChannelLinker } from "./chatChannelLinks.ts";
import {
  type ChatOutboxRow,
  describeAgentSend,
  describeChatDelivery,
  OUTBOX_REF_SQL,
  readUnsentState,
  WITH_UNSENT_SQL,
} from "./chatDelivery.ts";
import { queryMessageFiles } from "./chatFiles.ts";
import { readMessageBody } from "./chatMessageBody.ts";
import { createAnswerDescriber, createQuoteLinker } from "./chatQuotes.ts";
import { parseChatReactions } from "./chatReactions.ts";
import {
  type ChatClock,
  formatChatActivityTime,
  formatChatDayLabel,
  formatChatMessageTime,
} from "./chatTimeLabels.ts";
import { keepWrittenOrder } from "./chatWrittenOrder.ts";
import { sqlAll, sqlGet } from "./queryRows.ts";
import { isThreadedByQuotes } from "./quotedThreads.ts";
import { DELETED_FLAG, FLAGGED_CHAT_FLAG } from "./shownInChannel.ts";

export { queryChannelDetails } from "./ChannelDetailsQuery.ts";

const DEFAULT_TIMELINE_LENGTH = 60;
const LONGEST_REACH_BACK = 500;
const NO_LIMIT = -1;
const ALSO_IN_CHANNEL_FLAG = 128;

interface RawChatItemRow extends ChatSenderRow, ChatOutboxRow {
  readonly id: string;
  readonly container_id: string;
  readonly parent_item_id: string | null;
  readonly sender_name: string;
  readonly sender_email: string;
  readonly sender_initials: string;
  readonly sender_tint: string;
  readonly created_at: number;
  readonly edited_at: number | null;
  readonly snippet: string;
  readonly flags_mask: number;
  readonly reply_count: number;
  readonly reactions_json: string;
  readonly rich_codec: number | null;
  readonly rich_ir_blob: Uint8Array | null;
  readonly unsent_reply_waits: number | null;
}

const CHAT_ITEM_SELECT = `
  SELECT i.id, i.account_id, i.sender_subject_id, (i.flags_mask & 8) != 0 AS is_self,
         i.container_id, i.parent_item_id, i.sender_name, i.sender_email, i.sender_initials,
         i.sender_tint, i.sender_avatar_url, i.created_at, i.edited_at, i.snippet, i.flags_mask,
         i.reply_count, i.reactions_json, b.rich_codec, b.rich_ir_blob,
         (${WITH_UNSENT_SQL} SELECT min(is_waiting) FROM unsent
          WHERE unsent.parent_item_id = i.id) AS unsent_reply_waits,
         o.id AS outbox_id,
         iif(json_extract(o.payload_json, '$.sendIdDetached') IS 1, NULL,
           json_extract(o.payload_json, '$.sendId')) AS outbox_send_id,
         o.state AS outbox_state, ${OUTBOX_REF_SQL} AS outbox_ref,
         coalesce(json_array_length(o.payload_json, '$.uploadedFileIds'), 0) > 0
           AND (o.state = 'uncertain'
             OR json_extract(o.payload_json, '$.mayHaveBeenSent') = 1) AS outbox_has_uploads,
         json_extract(o.payload_json, '$.isShared') AS outbox_is_shared,
         json_extract(o.payload_json, '$.mayHaveBeenSent') AS outbox_may_be_sent,
         json_type(o.payload_json, '$.meetingAsk') IS NOT NULL AS outbox_is_meeting_ask
  FROM items i
  LEFT JOIN item_blobs b ON b.item_rowid = i.rowid
  LEFT JOIN outbox o ON o.op_id = i.id`;

/** Messages of one person this close together stand under one name. */
const GROUP_MS = 5 * 60_000;

interface LastReplyRow {
  readonly sender_name: string;
  readonly is_self: number;
  readonly created_at: number;
}

/**
 * Tells who replied last to a message in the timeline, unless a later reply is missing here. Slack
 * counts its replies. Teams does not, but the timeline only goes back to the last gap.
 */
function readLastReply(
  db: DatabaseSync,
  row: RawChatItemRow,
  clock: ChatClock,
): ChatMessageView["lastReply"] {
  if (row.reply_count === 0) return undefined;
  const reply = sqlGet<LastReplyRow>(
    db,
    `SELECT sender_name, (flags_mask & 8) != 0 AS is_self, created_at FROM items
     WHERE parent_item_id = ?1 AND id NOT LIKE 'msg-local-%'
       AND ?2 <= (SELECT count(*) FROM items WHERE parent_item_id = ?1 AND id NOT LIKE 'msg-local-%')
     ORDER BY created_at DESC, external_id DESC LIMIT 1`,
    row.id,
    row.reply_count,
  );
  if (reply === undefined) return undefined;
  return {
    author: reply.sender_name,
    isSelf: reply.is_self === 1,
    time: formatChatActivityTime(reply.created_at, clock),
  };
}

function hydrateChatMessageRow(
  db: DatabaseSync,
  row: RawChatItemRow,
  clock: ChatClock,
  compact: boolean,
): ChatMessageView {
  return {
    id: row.id,
    channelId: row.container_id,
    parentId: row.parent_item_id ?? undefined,
    author: row.sender_name,
    authorId: readAuthorId(row),
    app: readAuthorApp(row),
    isSelf: (row.flags_mask & 8) !== 0,
    authorEmail: row.sender_email || undefined,
    initials: row.sender_initials,
    tint: row.sender_tint as AvatarTint,
    avatarUrl: readSenderAvatarUrl(db, row),
    time: formatChatMessageTime(row.created_at, clock),
    createdAt: row.created_at,
    dayLabel: formatChatDayLabel(row.created_at, clock),
    compact,
    body: row.snippet,
    ...readMessageBody(row),
    edited: row.edited_at !== null ? true : undefined,
    isDeleted: (row.flags_mask & DELETED_FLAG) !== 0 ? true : undefined,
    highlighted: (row.flags_mask & 16) !== 0,
    replyCount: row.reply_count,
    unsentReply: readUnsentState(row.unsent_reply_waits),
    replierAvatars: row.reply_count > 0 ? queryReplierAvatars(db, row.id) : [],
    reactions: parseChatReactions(row.reactions_json),
    attachments: queryMessageFiles(db, row.id),
    delivery: describeAgentSend(db, describeChatDelivery(row)),
  };
}

/** Keeps what was sent up to and including one message, or everything when none is given. */
function isUpToMessageSql(parameter: string): string {
  return `(${parameter} IS NULL OR (i.created_at, i.external_id) <=
    (SELECT created_at, external_id FROM items WHERE id = ${parameter}))`;
}

function isTimelineRowVisibleSql(alias: string): string {
  return `(${alias}.created_at >= ?2 OR (${alias}.flags_mask & ${String(FLAGGED_CHAT_FLAG)}) != 0 OR ${alias}.id IN (?5, ?6)
    OR EXISTS (SELECT 1 FROM inbox_items n WHERE n.flagged = 1 AND (n.target_id = ${alias}.id OR n.thread_id = ${alias}.id)))`;
}

/**
 * Adds the replies whose first message is further back than the ones shown, where a thread is made
 * of quotes. Nothing else there would tell of them.
 */
function withRepliesToEarlier(
  db: DatabaseSync,
  channelId: string,
  shown: ReadonlyArray<RawChatItemRow>,
): ReadonlyArray<RawChatItemRow> {
  const [oldest] = shown;
  if (oldest === undefined || !isThreadedByQuotes(db, channelId)) return shown;
  const shownIds = new Set(shown.map((row) => row.id));
  const replies = sqlAll<RawChatItemRow>(
    db,
    `${CHAT_ITEM_SELECT} JOIN items first ON first.id = i.parent_item_id
     WHERE i.container_id = ?1 AND i.created_at >= ?2 AND first.created_at < ?2`,
    channelId,
    oldest.created_at,
  ).filter((row) => !shownIds.has(row.id));
  if (replies.length === 0) return shown;
  return [...shown, ...replies].toSorted((a, b) => a.created_at - b.created_at);
}

/**
 * Leaves out stored messages older than a gap, until the messages in between are downloaded.
 * Replies join the timeline when they were also sent to it or when their thread is not shown.
 */
function queryNewestTimelineRows(
  db: DatabaseSync,
  channelId: string,
  reach: {
    readonly limit: number;
    readonly backToMs: number;
    readonly messageId: string;
    readonly endsAtMessageId: string | undefined;
  },
): ReadonlyArray<RawChatItemRow> {
  const fromMs =
    sqlGet<{ readonly from_ms: number | null }>(
      db,
      `SELECT json_extract(meta_json, '$.completeFromMs') AS from_ms FROM containers WHERE id = ?`,
      channelId,
    )?.from_ms ?? 0;
  const rows = sqlAll<RawChatItemRow>(
    db,
    `${CHAT_ITEM_SELECT}
     WHERE i.container_id = ?1
       AND ${isTimelineRowVisibleSql("i")}
       AND ${isUpToMessageSql("?6")}
       AND (i.parent_item_id IS NULL OR i.id = ?5 OR (i.flags_mask & ${String(ALSO_IN_CHANNEL_FLAG)}) != 0
         OR NOT EXISTS (SELECT 1 FROM items p WHERE p.id = i.parent_item_id AND p.created_at >= ?2))
     ORDER BY i.created_at DESC, i.external_id DESC
     LIMIT MAX(?3,
       MIN(${String(LONGEST_REACH_BACK)},
         1 + (SELECT count(*) FROM items WHERE container_id = ?1 AND created_at >= ?4)),
       1 + (SELECT count(*) FROM items WHERE container_id = ?1 AND created_at >=
         (SELECT created_at FROM items WHERE id = ?5 AND container_id = ?1)))`,
    channelId,
    fromMs,
    reach.limit,
    reach.backToMs,
    reach.messageId,
    reach.endsAtMessageId ?? null,
  );
  const returnedIds = new Set(rows.map((row) => row.id));
  const shown = rows
    .filter(
      (row) =>
        row.parent_item_id === null ||
        row.id === reach.messageId ||
        (row.flags_mask & ALSO_IN_CHANNEL_FLAG) !== 0 ||
        !returnedIds.has(row.parent_item_id),
    )
    .toReversed();
  return reach.endsAtMessageId === undefined ? withRepliesToEarlier(db, channelId, shown) : shown;
}

/** Reads the replies of a thread, all of them or the newest few. Its first message is among these. */
function queryThreadRows(
  db: DatabaseSync,
  channelId: string,
  thread: {
    readonly parentId: string;
    readonly includeParent: boolean;
    readonly limit: number | undefined;
    readonly endsAtMessageId: string | undefined;
  },
): ReadonlyArray<RawChatItemRow> {
  return sqlAll<RawChatItemRow>(
    db,
    `SELECT * FROM (${CHAT_ITEM_SELECT}
     WHERE i.container_id = ?1 AND (i.parent_item_id = ?2 OR (?3 AND i.id = ?2))
       AND ${isUpToMessageSql("?5")}
     ORDER BY i.id = ?2 DESC, i.created_at DESC, i.external_id DESC
     LIMIT ?4) ORDER BY created_at, id = ?2 DESC, id`,
    channelId,
    thread.parentId,
    thread.includeParent ? 1 : 0,
    thread.limit ?? NO_LIMIT,
    thread.endsAtMessageId ?? null,
  );
}

/** Two people can share a name, and the bots of a workspace can share an id. */
function identifySender(row: RawChatItemRow): string {
  return (row.flags_mask & 8) !== 0 ? "self" : `${row.sender_subject_id}:${row.sender_name}`;
}

function isIncludedChat(db: DatabaseSync, channelId: string): boolean {
  return (
    sqlGet<{ readonly id: string }>(
      db,
      `SELECT c.id
       FROM containers c
       JOIN accounts a ON a.id = c.account_id AND a.enabled = 1
       WHERE c.id = ? AND c.is_included = 1`,
      channelId,
    ) !== undefined
  );
}

/** Reads messages for a channel, DM, or reply thread with strict channel ownership enforcement. */
export function queryChatMessages(
  db: DatabaseSync,
  options: {
    readonly channelId: string;
    readonly parentId?: string | undefined;
    readonly includeParent?: boolean | undefined;
    readonly limit?: number | undefined;
    /** Goes past the limit, up to a point, when needed to include a message from this moment. */
    readonly reachesBackToMs?: number | undefined;
    /** Goes past the limit, however far, to include a message the user opened and the one before. */
    readonly reachesMessageId?: string | undefined;
    /** Leaves out what was sent after this message. */
    readonly endsAtMessageId?: string | undefined;
    readonly clock: ChatClock;
  },
): Array<ChatMessageView> {
  if (!isIncludedChat(db, options.channelId)) return [];
  const rows =
    options.parentId !== undefined
      ? queryThreadRows(db, options.channelId, {
          parentId: options.parentId,
          includeParent: options.includeParent === true,
          limit: options.limit,
          endsAtMessageId: options.endsAtMessageId,
        })
      : queryNewestTimelineRows(db, options.channelId, {
          limit: options.limit ?? DEFAULT_TIMELINE_LENGTH,
          backToMs: options.reachesBackToMs ?? Infinity,
          messageId: options.reachesMessageId ?? "",
          endsAtMessageId: options.endsAtMessageId,
        });

  const linkChannels = createChannelLinker(db, options.channelId);
  const linkQuotes = createQuoteLinker(db, options.channelId, options.clock);
  const isQuotedThread =
    options.parentId !== undefined && isThreadedByQuotes(db, options.channelId);
  const describeAnswer = createAnswerDescriber();
  let prevSender = "";
  let prevAt = 0;
  let prevDayLabel = "";

  return keepWrittenOrder(db, rows, options.clock).map(({ row, at }) => {
    const dayLabel = formatChatDayLabel(row.created_at, options.clock);
    const sender = identifySender(row);
    const compact = sender === prevSender && dayLabel === prevDayLabel && at - prevAt <= GROUP_MS;
    prevSender = sender;
    prevAt = at;
    prevDayLabel = dayLabel;
    const hydrated = hydrateChatMessageRow(db, row, options.clock, compact);
    const writer = hydrated.isSelf ? "self-local" : row.sender_subject_id;
    const message = isQuotedThread ? describeAnswer(hydrated, writer) : hydrated;
    return {
      ...message,
      lastReply: row.parent_item_id === null ? readLastReply(db, row, options.clock) : undefined,
      blocks: linkQuotes(linkChannels(message.blocks)),
    };
  });
}
