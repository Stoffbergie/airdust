import type { DatabaseSync } from "node:sqlite";

import type { AvatarTint, InboxItemKind, InboxItemView, SourceKind } from "@airdust/contracts";

import { sqlAll } from "./queryRows.ts";

interface InboxRowSql {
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
  readonly title: string;
  readonly snippet: string;
  readonly time_label: string;
  readonly group_label: string;
  readonly arrived_at: number;
  readonly event_start_at: number | null;
  readonly initials: string | null;
  readonly tint: string | null;
  readonly avatar_url: string | null;
  readonly unread: number;
  readonly flagged: number;
  readonly overlap_cue: string | null;
  readonly rev: number;
}

function mapInboxRow(row: InboxRowSql): InboxItemView {
  return {
    id: row.id,
    kind: row.kind as InboxItemKind,
    source: row.source as SourceKind,
    accountId: row.account_id,
    account: row.account_label,
    group: row.group_label,
    sender: row.sender,
    title: row.title,
    snippet: row.snippet,
    time: row.time_label,
    arrivedAt: row.arrived_at,
    eventStartAt: row.event_start_at ?? undefined,
    initials: row.initials ?? undefined,
    tint: (row.tint ?? undefined) as AvatarTint | undefined,
    avatarUrl: row.avatar_url ?? undefined,
    channelId: row.channel_id ?? undefined,
    calendarDay: row.calendar_day ?? undefined,
    calendarDayNum: row.calendar_day_num ?? undefined,
    draftRef: row.draft_ref ?? undefined,
    agentClient: row.agent_client ?? undefined,
    unread: row.unread === 1,
    flagged: row.flagged === 1,
    cue: row.overlap_cue ?? undefined,
    rev: row.rev,
  };
}

/** Reads Unified Inbox items using the covering index `idx_inbox_feed_covering`. */
export function queryInboxItems(
  db: DatabaseSync,
  options: { readonly includeSettled?: boolean; readonly accountIds?: ReadonlyArray<string> },
): Array<InboxItemView> {
  const whereParts: Array<string> = [];
  const params: Array<string> = [];
  if (options.includeSettled !== true) {
    whereParts.push("state = 'open'");
  }
  if (options.accountIds !== undefined) {
    if (options.accountIds.length === 0) {
      return [];
    }
    whereParts.push(`account_id IN (${options.accountIds.map(() => "?").join(", ")})`);
    params.push(...options.accountIds);
  }
  const whereClause = whereParts.length > 0 ? `WHERE ${whereParts.join(" AND ")}` : "";
  const rows = sqlAll<InboxRowSql>(
    db,
    `SELECT id, account_id, account_label, source, kind, target_id, thread_id, channel_id,
            calendar_day, calendar_day_num, draft_ref, agent_client, sender, title, snippet,
            time_label, group_label, arrived_at, event_start_at, initials, tint, avatar_url,
            unread, flagged, overlap_cue, rev
     FROM inbox_items
     ${whereClause}
     ORDER BY arrived_at DESC
     LIMIT 200`,
    ...params,
  );
  return rows.map(mapInboxRow);
}
