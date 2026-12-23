import type { DatabaseSync } from "node:sqlite";

import type { AvatarTint, ChatChannelView, DirectMessageView } from "@airdust/contracts";

import { UNSENT_SQL } from "./chatDelivery.ts";
import { type ChatClock, formatChatActivityTime } from "./chatTimeLabels.ts";
import { readPersonPresence } from "./peoplePresence.ts";
import { sqlAll } from "./queryRows.ts";
import { isUnnamedChat } from "./unnamedChat.ts";

const HAS_UNSENT_SQL = `EXISTS (${UNSENT_SQL} AND unsent.container_id = c.id)`;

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
    initials: isUnnamedChat(r.name) ? "" : (r.initials ?? r.name.slice(0, 2).toUpperCase()),
    tint: (r.tint ?? "a") as AvatarTint,
    avatarUrl: r.avatar_url ?? undefined,
    preview: r.topic,
    time: formatChatActivityTime(r.last_activity_ms, clock),
    unread: r.unread_count,
    hasUnsent: r.has_unsent === 1,
    presence:
      readPersonPresence(r.id) ?? ((r.presence ?? "unknown") as DirectMessageView["presence"]),
  }));
}
