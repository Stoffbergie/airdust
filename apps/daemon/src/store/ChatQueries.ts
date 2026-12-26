import type { DatabaseSync } from "node:sqlite";

import type { AvatarTint, ChatMessageView } from "@airdust/contracts";

import { readAuthorId } from "./chatAuthorId.ts";
import { type ChatSenderRow, queryReplierAvatars, readSenderAvatarUrl } from "./chatAvatars.ts";
import { createChannelLinker } from "./chatChannelLinks.ts";
import { describeChatDelivery, WITH_UNSENT_SQL } from "./chatDelivery.ts";
import { readBodyBlocks } from "./chatMessageBody.ts";
import { parseChatReactions } from "./chatReactions.ts";
import {
  type ChatClock,
  formatChatActivityTime,
  formatChatDayLabel,
  formatChatMessageTime,
} from "./chatTimeLabels.ts";
import { formatBytesLabel, sqlAll, sqlGet } from "./queryRows.ts";

export { queryChannelDetails } from "./ChannelDetailsQuery.ts";

const DEFAULT_TIMELINE_LENGTH = 60;
const LONGEST_REACH_BACK = 500;
const ALSO_IN_CHANNEL_FLAG = 128;

interface RawChatItemRow extends ChatSenderRow {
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
  readonly has_unsent_reply: number;
  readonly outbox_id: string | null;
  readonly outbox_state: string | null;
  readonly outbox_ref: string | null;
}

const CHAT_ITEM_SELECT = `
  SELECT i.id, i.account_id, i.sender_subject_id, (i.flags_mask & 8) != 0 AS is_self,
         i.container_id, i.parent_item_id, i.sender_name, i.sender_email, i.sender_initials,
         i.sender_tint, i.sender_avatar_url, i.created_at, i.edited_at, i.snippet, i.flags_mask,
         i.reply_count, i.reactions_json, b.rich_codec, b.rich_ir_blob,
         EXISTS (${WITH_UNSENT_SQL} SELECT 1 FROM unsent WHERE unsent.parent_item_id = i.id)
           AS has_unsent_reply,
         o.id AS outbox_id, o.state AS outbox_state, o.provider_ref AS outbox_ref
  FROM items i
  LEFT JOIN item_blobs b ON b.item_rowid = i.rowid
  LEFT JOIN outbox o ON o.op_id = i.id`;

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

function loadChatRowExtras(db: DatabaseSync, itemId: string, replyCount: number) {
  const attRows = sqlAll<{
    readonly id: string;
    readonly filename: string;
    readonly mime_type: string;
    readonly size_bytes: number;
    readonly is_inline: number;
    readonly is_downloaded: number;
  }>(
    db,
    `SELECT id, filename, mime_type, size_bytes, is_inline, is_downloaded FROM attachments WHERE item_id = ?`,
    itemId,
  );
  return { attRows, replierAvatars: replyCount > 0 ? queryReplierAvatars(db, itemId) : [] };
}

function hydrateChatMessageRow(
  db: DatabaseSync,
  row: RawChatItemRow,
  clock: ChatClock,
  compact: boolean,
): ChatMessageView {
  const { attRows, replierAvatars } = loadChatRowExtras(db, row.id, row.reply_count);
  return {
    id: row.id,
    channelId: row.container_id,
    parentId: row.parent_item_id ?? undefined,
    author: row.sender_name,
    authorId: readAuthorId(row),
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
    blocks: readBodyBlocks(row),
    edited: row.edited_at !== null ? true : undefined,
    highlighted: (row.flags_mask & 16) !== 0,
    replyCount: row.reply_count,
    hasUnsentReply: row.has_unsent_reply === 1 ? true : undefined,
    replierAvatars,
    reactions: parseChatReactions(row.reactions_json),
    attachments: attRows.map((a) => ({
      id: a.id,
      name: a.filename,
      mimeType: a.mime_type,
      sizeBytes: a.size_bytes,
      sizeLabel: a.size_bytes > 0 ? formatBytesLabel(a.size_bytes) : "",
      isInline: a.is_inline === 1,
      isDownloaded: a.is_downloaded === 1,
    })),
    delivery: describeChatDelivery(row),
  };
}

/**
 * Leaves out stored messages older than a gap, until the messages in between are downloaded.
 * Replies join the timeline when they were also sent to it or when their thread is not shown.
 */
function queryNewestTimelineRows(
  db: DatabaseSync,
  channelId: string,
  reach: { readonly limit: number; readonly backToMs: number; readonly messageId: string },
): ReadonlyArray<RawChatItemRow> {
  const fromMs =
    sqlGet<{ readonly from_ms: number | null }>(
      db,
      `SELECT json_extract(meta_json, '$.completeFromMs') AS from_ms FROM containers WHERE id = ?`,
      channelId,
    )?.from_ms ?? 0;
  return sqlAll<RawChatItemRow>(
    db,
    `${CHAT_ITEM_SELECT}
     WHERE i.container_id = ?1 AND i.created_at >= ?2
       AND (i.parent_item_id IS NULL OR (i.flags_mask & ${String(ALSO_IN_CHANNEL_FLAG)}) != 0
         OR NOT EXISTS (SELECT 1 FROM items p WHERE p.id = i.parent_item_id AND p.created_at >= ?2))
     ORDER BY i.created_at DESC, i.external_id DESC
     LIMIT MAX(?3,
       MIN(${String(LONGEST_REACH_BACK)},
         (SELECT count(*) FROM items WHERE container_id = ?1 AND created_at >= ?4)),
       1 + (SELECT count(*) FROM items WHERE container_id = ?1 AND created_at >=
         (SELECT created_at FROM items WHERE id = ?5 AND container_id = ?1 AND created_at >= ?2)))`,
    channelId,
    fromMs,
    reach.limit,
    reach.backToMs,
    reach.messageId,
  ).toReversed();
}

/** Two people can share a name, and the bots of a workspace can share an id. */
function identifySender(row: RawChatItemRow): string {
  return (row.flags_mask & 8) !== 0 ? "self" : `${row.sender_subject_id}:${row.sender_name}`;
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
    readonly clock: ChatClock;
  },
): Array<ChatMessageView> {
  const rows =
    options.parentId !== undefined
      ? sqlAll<RawChatItemRow>(
          db,
          `${CHAT_ITEM_SELECT}
           WHERE i.container_id = ? AND (i.parent_item_id = ? OR (? AND i.id = ?))
           ORDER BY i.created_at ASC, i.external_id ASC`,
          options.channelId,
          options.parentId,
          options.includeParent === true ? 1 : 0,
          options.parentId,
        )
      : queryNewestTimelineRows(db, options.channelId, {
          limit: options.limit ?? DEFAULT_TIMELINE_LENGTH,
          backToMs: options.reachesBackToMs ?? Infinity,
          messageId: options.reachesMessageId ?? "",
        });

  const linkChannels = createChannelLinker(db, options.channelId);
  let prevSender = "";
  let prevCreatedAt = 0;
  let prevDayLabel = "";

  return rows.map((row) => {
    const dayLabel = formatChatDayLabel(row.created_at, options.clock);
    const sender = identifySender(row);
    const compact =
      sender === prevSender &&
      dayLabel === prevDayLabel &&
      row.created_at - prevCreatedAt <= 5 * 60_000 &&
      row.created_at >= prevCreatedAt;
    prevSender = sender;
    prevCreatedAt = row.created_at;
    prevDayLabel = dayLabel;
    const message = hydrateChatMessageRow(db, row, options.clock, compact);
    return {
      ...message,
      lastReply: options.parentId === undefined ? readLastReply(db, row, options.clock) : undefined,
      blocks: linkChannels(message.blocks),
    };
  });
}
