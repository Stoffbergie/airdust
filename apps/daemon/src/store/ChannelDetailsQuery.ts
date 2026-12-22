import type { DatabaseSync } from "node:sqlite";

import type { AvatarTint, ChannelDetailsView, ChannelMemberView } from "@airdust/contracts";

import { formatBytesLabel, sqlAll, sqlGet } from "./queryRows.ts";

function queryChannelMembers(
  db: DatabaseSync,
  accountId: string,
  source: string,
): Array<ChannelMemberView> {
  const memberRows = sqlAll<{
    readonly subject_id: string;
    readonly display_name: string;
    readonly value_norm: string;
    readonly initials: string;
    readonly tint: string;
    readonly avatar_url: string | null;
    readonly is_self: number;
    readonly presence: string;
    readonly presence_observed_at: number | null;
    readonly dm_id: string | null;
  }>(
    db,
    `SELECT subject_id, display_name, value_norm, initials, tint, avatar_url, is_self, presence, presence_observed_at, dm_id
     FROM identity_endpoints
     WHERE account_id = ? AND source = ?
     ORDER BY is_self DESC, display_name ASC`,
    accountId,
    source,
  );
  return memberRows.map((m) => ({
    id: m.subject_id,
    name: m.display_name,
    email: m.value_norm || undefined,
    initials: m.initials,
    tint: m.tint as AvatarTint,
    avatarUrl: m.avatar_url ?? undefined,
    isSelf: m.is_self === 1,
    presence: m.presence as ChannelMemberView["presence"],
    presenceObservedAt: m.presence_observed_at ?? undefined,
    dmId: m.dm_id ?? undefined,
  }));
}

/** Reads Channel Details inspector data (shared files + members with live presence, `05`). */
export function queryChannelDetails(
  db: DatabaseSync,
  channelId: string,
): ChannelDetailsView | undefined {
  const ch = sqlGet<{
    readonly id: string;
    readonly account_id: string;
    readonly source: string;
    readonly workspace_name: string;
    readonly name: string;
    readonly topic: string;
    readonly member_count: number;
    readonly complete_from_ms: number | null;
  }>(
    db,
    `SELECT id, account_id, source, workspace_name, name, topic, member_count,
            json_extract(meta_json, '$.completeFromMs') AS complete_from_ms
     FROM containers WHERE id = ?`,
    channelId,
  );
  if (ch === undefined) {
    return undefined;
  }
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
  const members = queryChannelMembers(db, ch.account_id, ch.source);
  return {
    channelId: ch.id,
    name: ch.name,
    sourceLabel: ch.workspace_name,
    topic: ch.topic,
    memberCount: Math.max(ch.member_count, members.length),
    sharedFiles: fileRows.map((f) => ({
      id: f.id,
      name: f.filename,
      mimeType: f.mime_type,
      sizeBytes: f.size_bytes,
      sizeLabel: formatBytesLabel(f.size_bytes),
      isInline: f.is_inline === 1,
      isDownloaded: f.is_downloaded === 1,
    })),
    members,
    hasOlderMessages: (ch.complete_from_ms ?? 0) > 0,
  };
}
