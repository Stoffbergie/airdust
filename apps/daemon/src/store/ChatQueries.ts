// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import type {
  AvatarTint,
  ChatChannelView,
  ChatMessageView,
  ChatReactionView,
  DirectMessageView,
} from "@airdust/contracts";

import { formatBytesLabel, parseJsonSafe, sqlAll } from "./queryRows.ts";

export { queryChannelDetails } from "./ChannelDetailsQuery.ts";

function formatTime(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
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
  }>(
    db,
    `SELECT id, account_id, source, workspace_name, name, topic, unread_count, member_count
     FROM containers
     WHERE kind = 'channel' AND is_included = 1
     ORDER BY source ASC, name ASC`,
  );
  return rows.map((r) => ({
    id: r.id,
    accountId: r.account_id,
    source: r.source as "teams" | "slack",
    workspaceName: r.workspace_name,
    name: r.name,
    topic: r.topic,
    unread: r.unread_count,
    memberCount: r.member_count,
  }));
}

/** Reads direct message conversations joined with account-scoped identity presence. */
export function queryDirectMessages(db: DatabaseSync): Array<DirectMessageView> {
  const rows = sqlAll<{
    readonly id: string;
    readonly account_id: string;
    readonly source: string;
    readonly name: string;
    readonly topic: string;
    readonly unread_count: number;
    readonly value_norm: string | null;
    readonly initials: string | null;
    readonly tint: string | null;
    readonly avatar_url: string | null;
    readonly presence: string | null;
  }>(
    db,
    `SELECT c.id, c.account_id, c.source, c.name, c.topic, c.unread_count,
            e.value_norm, e.initials, e.tint, e.avatar_url, e.presence
     FROM containers c
     LEFT JOIN identity_endpoints e ON e.dm_id = c.id AND e.account_id = c.account_id
     WHERE c.kind = 'dm' AND c.is_included = 1
     ORDER BY c.id ASC`,
  );
  return rows.map((r) => ({
    id: r.id,
    accountId: r.account_id,
    source: r.source as "teams" | "slack",
    name: r.name,
    email: r.value_norm ?? undefined,
    initials: r.initials ?? r.name.slice(0, 2).toUpperCase(),
    tint: (r.tint ?? "a") as AvatarTint,
    avatarUrl: r.avatar_url ?? undefined,
    preview: r.topic,
    time: "Yesterday",
    unread: r.unread_count,
    presence: (r.presence ?? "unknown") as DirectMessageView["presence"],
  }));
}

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
  readonly snippet: string;
  readonly flags_mask: number;
  readonly reply_count: number;
  readonly reactions_json: string;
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
          `SELECT DISTINCT sender_initials, sender_tint, sender_avatar_url FROM items WHERE parent_item_id = ? LIMIT 3`,
          itemId,
        )
      : [];
  return { attRows, replierRows };
}

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function formatChatDayLabel(createdAt: number, nowMs: number): string {
  const dayMs = 86_400_000;
  const diffDays = Math.floor(
    (nowMs - (nowMs % dayMs) - (createdAt - (createdAt % dayMs))) / dayMs,
  );
  if (diffDays <= 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  const d = new Date(createdAt);
  return `${String(d.getUTCDate())} ${SHORT_MONTHS[d.getUTCMonth()] ?? "Dec"}`;
}

function hydrateChatMessageRow(
  db: DatabaseSync,
  row: RawChatItemRow,
  nowMs: number,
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
    time: formatTime(row.created_at),
    createdAt: row.created_at,
    dayLabel: formatChatDayLabel(row.created_at, nowMs),
    compact,
    body: row.snippet,
    highlighted: (row.flags_mask & 16) !== 0,
    replyCount: row.reply_count,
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
      sizeLabel: formatBytesLabel(a.size_bytes),
      isInline: a.is_inline === 1,
      isDownloaded: a.is_downloaded === 1,
    })),
    stagedNoSend: (row.flags_mask & 64) !== 0 ? true : undefined,
  };
}

/** Reads messages for a channel, DM, or reply thread with strict channel ownership enforcement. */
export function queryChatMessages(
  db: DatabaseSync,
  options: {
    readonly channelId: string;
    readonly parentId?: string | undefined;
    readonly nowMs: number;
  },
): Array<ChatMessageView> {
  const rows =
    options.parentId !== undefined
      ? sqlAll<RawChatItemRow>(
          db,
          `SELECT id, container_id, parent_item_id, sender_name, sender_email, sender_initials,
                  sender_tint, sender_avatar_url, created_at, snippet, flags_mask, reply_count, reactions_json
           FROM items WHERE container_id = ? AND parent_item_id = ? ORDER BY created_at ASC`,
          options.channelId,
          options.parentId,
        )
      : sqlAll<RawChatItemRow>(
          db,
          `SELECT id, container_id, parent_item_id, sender_name, sender_email, sender_initials,
                  sender_tint, sender_avatar_url, created_at, snippet, flags_mask, reply_count, reactions_json
           FROM items WHERE container_id = ? AND parent_item_id IS NULL ORDER BY created_at ASC`,
          options.channelId,
        );

  let prevAuthor = "";
  let prevCreatedAt = 0;

  return rows.map((row) => {
    const compact =
      row.sender_name === prevAuthor &&
      row.created_at - prevCreatedAt <= 5 * 60_000 &&
      row.created_at >= prevCreatedAt;
    prevAuthor = row.sender_name;
    prevCreatedAt = row.created_at;
    return hydrateChatMessageRow(db, row, options.nowMs, compact);
  });
}
