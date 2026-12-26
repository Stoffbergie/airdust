import type { DatabaseSync } from "node:sqlite";

import type { AvatarTint, ChannelDetailsView, ChannelMemberView } from "@airdust/contracts";

import {
  type ChatContainerMeta,
  chatLookedAtMs,
  chatReadUpToMs,
} from "../adapters/chatContainerMeta.ts";
import { type ChatSenderRow, readSenderAvatarUrl } from "./chatAvatars.ts";
import { type ChatClock, formatChatMoment } from "./chatTimeLabels.ts";
import { formatBytesLabel, parseJsonSafe, sqlAll, sqlGet } from "./queryRows.ts";

const RECENT_WRITERS_LIMIT = 12;

/** Lists who wrote in a conversation, latest first, with the direct message to each if known. */
function queryRecentWriters(db: DatabaseSync, channelId: string): Array<ChannelMemberView> {
  interface WriterRow extends ChatSenderRow {
    readonly sender_name: string;
    readonly sender_initials: string;
    readonly sender_tint: string;
    readonly presence: string | null;
    readonly presence_observed_at: number | null;
    readonly dm_id: string | null;
    readonly last_written_ms: number;
  }
  return sqlAll<WriterRow>(
    db,
    `WITH writers AS MATERIALIZED (
       SELECT account_id, source, sender_subject_id, sender_name, sender_initials, sender_tint,
              sender_avatar_url, (flags_mask & 8) != 0 AS is_self, MAX(created_at) AS last_written_ms
       FROM items WHERE container_id = ?
       GROUP BY CASE WHEN (flags_mask & 8) != 0 THEN 'self'
                     ELSE sender_subject_id || ':' || sender_name END
       ORDER BY last_written_ms DESC LIMIT ?)
     SELECT w.*, e.presence, e.presence_observed_at, e.dm_id
     FROM writers w LEFT JOIN identity_endpoints e ON e.rowid = (
       SELECT rowid FROM identity_endpoints
       WHERE account_id = w.account_id AND source = w.source
         AND (w.sender_subject_id IN (subject_id, value_norm)
           OR w.sender_subject_id LIKE '%/' || value_norm)
       LIMIT 1)
     ORDER BY w.last_written_ms DESC`,
    channelId,
    RECENT_WRITERS_LIMIT,
  ).map((writer) => ({
    id: `${writer.sender_subject_id}:${writer.sender_name}`,
    name: writer.sender_name,
    initials: writer.sender_initials,
    tint: writer.sender_tint as AvatarTint,
    avatarUrl: readSenderAvatarUrl(db, writer),
    isSelf: writer.is_self === 1,
    presence: (writer.presence ?? "unknown") as ChannelMemberView["presence"],
    presenceObservedAt: writer.presence_observed_at ?? undefined,
    dmId: writer.dm_id ?? undefined,
  }));
}

/** Reads Channel Details inspector data (shared files and who writes there, `05`). */
export function queryChannelDetails(
  db: DatabaseSync,
  channelId: string,
  clock: ChatClock,
): ChannelDetailsView | undefined {
  const ch = sqlGet<{
    readonly id: string;
    readonly workspace_name: string;
    readonly name: string;
    readonly topic: string;
    readonly member_count: number;
    readonly meta_json: string;
  }>(
    db,
    `SELECT id, workspace_name, name, topic, member_count, meta_json
     FROM containers WHERE id = ?`,
    channelId,
  );
  if (ch === undefined) {
    return undefined;
  }
  const meta = parseJsonSafe<ChatContainerMeta>(ch.meta_json, {});
  const lookedAtMs = chatLookedAtMs(meta);
  const fileRows = sqlAll<{
    readonly id: string;
    readonly filename: string;
    readonly mime_type: string;
    readonly size_bytes: number;
    readonly is_inline: number;
    readonly is_downloaded: number;
  }>(
    db,
    `SELECT id, filename, mime_type, size_bytes, is_inline, is_downloaded
     FROM attachments WHERE container_id = ? ORDER BY created_at DESC LIMIT 8`,
    channelId,
  );
  return {
    channelId: ch.id,
    name: ch.name,
    sourceLabel: ch.workspace_name,
    topic: ch.topic,
    memberCount: ch.member_count,
    sharedFiles: fileRows.map((f) => ({
      id: f.id,
      name: f.filename,
      mimeType: f.mime_type,
      sizeBytes: f.size_bytes,
      sizeLabel: f.size_bytes > 0 ? formatBytesLabel(f.size_bytes) : "",
      isInline: f.is_inline === 1,
      isDownloaded: f.is_downloaded === 1,
    })),
    recentWriters: queryRecentWriters(db, channelId),
    readUpToMs: chatReadUpToMs(meta),
    lastLooked: lookedAtMs === undefined ? undefined : formatChatMoment(lookedAtMs, clock),
    hasOlderMessages: (meta.completeFromMs ?? 0) > 0,
  };
}
