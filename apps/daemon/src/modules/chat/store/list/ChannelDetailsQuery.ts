import type { DatabaseSync } from "node:sqlite";

import type { AvatarTint, ChannelDetailsView, ChannelMemberView } from "@airdust/contracts";

import { parseJsonSafe, sqlAll, sqlGet } from "../../../../store/queryRows.ts";
import { readShownPresence } from "../../../presence/store/peoplePresence.ts";
import {
  type ChatContainerMeta,
  chatLookedAtMs,
  chatReadUpToMs,
} from "../../list/chatContainerMeta.ts";
import { readAuthorId } from "../messages/chatAuthorId.ts";
import { queryRecentFiles } from "../messages/chatFiles.ts";
import { type ChatClock, formatChatMoment } from "../messages/chatTimeLabels.ts";
import { type ChatSenderRow, readSenderAvatarUrl } from "./chatAvatars.ts";
import { describeNotify, readDefaultNotifyReach } from "./chatNotify.ts";
import { readTopic } from "./chatTopic.ts";
import { isTopicLastMessage } from "./teamsListedText.ts";

const RECENT_WRITERS_LIMIT = 12;

/** Lists who wrote in a conversation, latest first, with the direct message to each if known. */
function queryRecentWriters(
  db: DatabaseSync,
  channelId: string,
  clock: ChatClock,
): Array<ChannelMemberView> {
  interface WriterRow extends ChatSenderRow {
    readonly sender_name: string;
    readonly sender_initials: string;
    readonly sender_tint: string;
    readonly presence: string | null;
    readonly dm_id: string | null;
    readonly flags_mask: number;
    readonly last_written_ms: number;
  }
  const seen = new Set<string>();
  const writers: Array<ChannelMemberView> = [];
  for (const writer of sqlAll<WriterRow>(
    db,
    `WITH writers AS MATERIALIZED (
       SELECT account_id, source, sender_subject_id, sender_name, sender_initials, sender_tint,
              sender_avatar_url, flags_mask, (flags_mask & 8) != 0 AS is_self, MAX(created_at) AS last_written_ms
       FROM items WHERE container_id = ?
       GROUP BY CASE WHEN (flags_mask & 8) != 0 THEN 'self'
                     ELSE sender_subject_id || ':' || sender_name END
       ORDER BY last_written_ms DESC LIMIT ?)
     SELECT w.*, e.presence, e.dm_id
     FROM writers w LEFT JOIN identity_endpoints e ON e.rowid = (
       SELECT rowid FROM identity_endpoints
       WHERE account_id = w.account_id AND source = w.source
         AND (w.sender_subject_id IN (subject_id, value_norm)
           OR w.sender_subject_id LIKE '%/' || value_norm)
       LIMIT 1)
     ORDER BY w.last_written_ms DESC`,
    channelId,
    RECENT_WRITERS_LIMIT * 3,
  )) {
    const id = readAuthorId(writer) ?? `${writer.sender_subject_id}:${writer.sender_name}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const isSelf = writer.is_self === 1;
    const shown = isSelf ? undefined : readShownPresence(db, writer.account_id, id, clock);
    writers.push({
      id,
      name: writer.sender_name,
      initials: writer.sender_initials,
      tint: writer.sender_tint as AvatarTint,
      avatarUrl: readSenderAvatarUrl(db, writer),
      isSelf,
      presence:
        shown?.presence ?? ((writer.presence ?? "unknown") as ChannelMemberView["presence"]),
      awaySince: shown?.awaySince,
      until: shown?.until,
      outOfOffice: shown?.outOfOffice,
      dmId: writer.dm_id ?? undefined,
    });
    if (writers.length === RECENT_WRITERS_LIMIT) break;
  }
  return writers;
}

/** Reads Channel Details inspector data (shared files and who writes there, `05`). */
export function queryChannelDetails(
  db: DatabaseSync,
  channelId: string,
  clock: ChatClock,
): ChannelDetailsView | undefined {
  const ch = sqlGet<{
    readonly id: string;
    readonly account_id: string;
    readonly kind: "channel" | "dm";
    readonly workspace_name: string;
    readonly name: string;
    readonly topic: string;
    readonly source: string;
    readonly member_count: number;
    readonly meta_json: string;
  }>(
    db,
    `SELECT c.id, c.account_id, c.kind, c.workspace_name, c.name, c.topic, a.source, c.member_count, c.meta_json
     FROM containers c
     JOIN accounts a ON a.id = c.account_id AND a.enabled = 1
     WHERE c.id = ? AND c.is_included = 1`,
    channelId,
  );
  if (ch === undefined) {
    return undefined;
  }
  const meta = parseJsonSafe<ChatContainerMeta>(ch.meta_json, {});
  const lookedAtMs = chatLookedAtMs(meta);
  return {
    channelId: ch.id,
    name: ch.name,
    sourceLabel: ch.workspace_name,
    topic: isTopicLastMessage(ch) ? [] : readTopic(db, ch),
    memberCount: ch.member_count,
    notify: describeNotify(meta.notify, readDefaultNotifyReach(db, channelId), clock.nowMs),
    sharedPhotos: queryRecentFiles(db, { channelId, kind: "photos" }, clock),
    sharedFiles: queryRecentFiles(db, { channelId, kind: "files" }, clock),
    recentWriters: queryRecentWriters(db, channelId, clock),
    readUpToMs: chatReadUpToMs(meta),
    lastLooked: lookedAtMs === undefined ? undefined : formatChatMoment(lookedAtMs, clock),
    hasOlderMessages: (meta.completeFromMs ?? 0) > 0,
  };
}
