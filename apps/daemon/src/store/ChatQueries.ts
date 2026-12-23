import type { DatabaseSync } from "node:sqlite";

import type {
  AvatarTint,
  ChatBodyBlock,
  ChatChannelView,
  ChatMessageView,
  ChatReactionView,
  DirectMessageView,
} from "@airdust/contracts";

import { decodeLosslessBlob } from "./blobCodec.ts";
import { describeChatDelivery } from "./chatDelivery.ts";
import {
  type ChatClock,
  formatChatActivityTime,
  formatChatDayLabel,
  formatChatMessageTime,
} from "./chatTimeLabels.ts";
import { formatBytesLabel, parseJsonSafe, sqlAll, sqlGet } from "./queryRows.ts";

export { queryChannelDetails } from "./ChannelDetailsQuery.ts";

const UNSENT_SQL = `SELECT 1 FROM outbox u JOIN items unsent ON unsent.id = u.op_id
  WHERE u.state IN ('staged_no_send', 'failed', 'uncertain')`;
const HAS_UNSENT_SQL = `EXISTS (${UNSENT_SQL} AND unsent.container_id = c.id)`;

/** Tells whether any reply of a thread is stored, leaving out those not sent yet. */
export function hasStoredReplies(db: DatabaseSync, parentId: string): boolean {
  const reply = sqlGet(
    db,
    `SELECT 1 FROM items WHERE parent_item_id = ? AND id NOT LIKE 'msg-local-%' LIMIT 1`,
    parentId,
  );
  return reply !== undefined;
}

/** Reads all chat channels across Teams and Slack. */
export function queryChatChannels(db: DatabaseSync): Array<ChatChannelView> {
  const rows = sqlAll<{
    readonly id: string;
    readonly account_id: string;
    readonly source: string;
    readonly workspace_name: string;
    readonly name: string;
    readonly topic: string;
    readonly unread_count: number;
    readonly member_count: number;
    readonly has_unsent: number;
  }>(
    db,
    `SELECT c.id, c.account_id, c.source, c.workspace_name, c.name, c.topic, c.unread_count,
            c.member_count, ${HAS_UNSENT_SQL} AS has_unsent
     FROM containers c
     JOIN accounts a ON a.id = c.account_id AND a.enabled = 1
     WHERE c.kind = 'channel' AND c.is_included = 1
     ORDER BY c.source ASC, c.name ASC`,
  );
  return rows.map((r) => ({
    id: r.id,
    accountId: r.account_id,
    source: r.source as "teams" | "slack",
    workspaceName: r.workspace_name,
    name: r.name,
    topic: r.topic,
    unread: r.unread_count,
    hasUnsent: r.has_unsent === 1,
    memberCount: r.member_count,
  }));
}

/** Reads direct message conversations joined with account-scoped identity presence. */
export function queryDirectMessages(db: DatabaseSync, clock: ChatClock): Array<DirectMessageView> {
  const rows = sqlAll<{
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
    readonly last_activity_ms: number | null;
    readonly has_unsent: number;
  }>(
    db,
    `SELECT c.id, c.account_id, c.source, c.workspace_name, c.name, c.topic,
            c.unread_count, e.value_norm, e.initials, e.tint, e.avatar_url, e.presence,
            COALESCE((SELECT MAX(i.created_at) FROM items i
                      WHERE i.container_id = c.id AND (i.flags_mask & 64) = 0),
                     NULLIF(json_extract(c.meta_json, '$.latestMs'), 0)) AS last_activity_ms,
            ${HAS_UNSENT_SQL} AS has_unsent
     FROM containers c
     JOIN accounts a ON a.id = c.account_id AND a.enabled = 1
     LEFT JOIN identity_endpoints e ON e.dm_id = c.id AND e.account_id = c.account_id
     WHERE c.kind = 'dm' AND c.is_included = 1
     ORDER BY last_activity_ms DESC NULLS LAST, c.id ASC`,
  );
  return rows.map((r) => ({
    id: r.id,
    accountId: r.account_id,
    source: r.source as "teams" | "slack",
    workspaceName: r.workspace_name,
    name: r.name,
    email: r.value_norm ?? undefined,
    initials: r.initials ?? r.name.slice(0, 2).toUpperCase(),
    tint: (r.tint ?? "a") as AvatarTint,
    avatarUrl: r.avatar_url ?? undefined,
    preview: r.topic,
    time: formatChatActivityTime(r.last_activity_ms, clock),
    unread: r.unread_count,
    hasUnsent: r.has_unsent === 1,
    presence: (r.presence ?? "unknown") as DirectMessageView["presence"],
  }));
}

const DEFAULT_TIMELINE_LENGTH = 60;
const LONGEST_REACH_BACK = 500;
const ALSO_IN_CHANNEL_FLAG = 128;

interface RawChatItemRow {
  readonly id: string;
  readonly container_id: string;
  readonly parent_item_id: string | null;
  readonly sender_name: string;
  readonly sender_email: string;
  readonly sender_initials: string;
  readonly sender_tint: string;
  readonly sender_avatar_url: string | null;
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
  SELECT i.id, i.container_id, i.parent_item_id, i.sender_name, i.sender_email, i.sender_initials,
         i.sender_tint, i.sender_avatar_url, i.created_at, i.edited_at, i.snippet, i.flags_mask,
         i.reply_count, i.reactions_json, b.rich_codec, b.rich_ir_blob,
         EXISTS (${UNSENT_SQL} AND unsent.parent_item_id = i.id) AS has_unsent_reply,
         o.id AS outbox_id, o.state AS outbox_state, o.provider_ref AS outbox_ref
  FROM items i
  LEFT JOIN item_blobs b ON b.item_rowid = i.rowid
  LEFT JOIN outbox o ON o.op_id = i.id`;

function readBodyBlocks(row: RawChatItemRow): ReadonlyArray<ChatBodyBlock> {
  if (row.rich_codec !== null && row.rich_ir_blob !== null) {
    const stored = decodeLosslessBlob(row.rich_codec, row.rich_ir_blob) as {
      readonly blocks?: ReadonlyArray<ChatBodyBlock>;
    };
    if (stored.blocks !== undefined) return stored.blocks;
  }
  return row.snippet.length > 0 ? [{ kind: "text", spans: [{ text: row.snippet }] }] : [];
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
  const replierRows =
    replyCount > 0
      ? sqlAll<{
          readonly sender_initials: string;
          readonly sender_tint: string;
          readonly sender_avatar_url: string | null;
        }>(
          db,
          `SELECT DISTINCT sender_initials, sender_tint, sender_avatar_url FROM items
           WHERE parent_item_id = ? AND id NOT LIKE 'msg-local-%' LIMIT 3`,
          itemId,
        )
      : [];
  return { attRows, replierRows };
}

function hydrateChatMessageRow(
  db: DatabaseSync,
  row: RawChatItemRow,
  clock: ChatClock,
  compact: boolean,
): ChatMessageView {
  const { attRows, replierRows } = loadChatRowExtras(db, row.id, row.reply_count);
  return {
    id: row.id,
    channelId: row.container_id,
    parentId: row.parent_item_id ?? undefined,
    author: row.sender_name,
    authorEmail: row.sender_email || undefined,
    initials: row.sender_initials,
    tint: row.sender_tint as AvatarTint,
    avatarUrl: row.sender_avatar_url ?? undefined,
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
    replierAvatars: replierRows.map((rep) => ({
      initials: rep.sender_initials,
      tint: rep.sender_tint as AvatarTint,
      avatarUrl: rep.sender_avatar_url ?? undefined,
    })),
    reactions: parseJsonSafe<Array<ChatReactionView>>(row.reactions_json, []),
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

  let prevAuthor = "";
  let prevCreatedAt = 0;
  let prevDayLabel = "";

  return rows.map((row) => {
    const dayLabel = formatChatDayLabel(row.created_at, options.clock);
    const compact =
      row.sender_name === prevAuthor &&
      dayLabel === prevDayLabel &&
      row.created_at - prevCreatedAt <= 5 * 60_000 &&
      row.created_at >= prevCreatedAt;
    prevAuthor = row.sender_name;
    prevCreatedAt = row.created_at;
    prevDayLabel = dayLabel;
    return hydrateChatMessageRow(db, row, options.clock, compact);
  });
}
