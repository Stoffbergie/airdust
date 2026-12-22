import type { DatabaseSync } from "node:sqlite";

import type {
  AvatarTint,
  InboxItemKind,
  InboxItemView,
  InboxTriageState,
  SourceKind,
} from "@airdust/contracts";

import { sqlAll, sqlGet } from "./queryRows.ts";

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
  readonly sender_email: string | null;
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
    senderEmail: row.sender_email ?? undefined,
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
  options: {
    readonly includeSettled?: boolean;
    readonly accountIds?: ReadonlyArray<string>;
    readonly skipHiddenChats?: boolean;
  },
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
  if (options.skipHiddenChats === true) {
    whereParts.push(
      `((channel_id IS NULL AND kind != 'channel') OR EXISTS (
         SELECT 1 FROM containers c
         WHERE c.id = channel_id AND c.account_id = inbox_items.account_id AND c.is_included = 1))`,
    );
  }
  const whereClause = whereParts.length > 0 ? `WHERE ${whereParts.join(" AND ")}` : "";
  const rows = sqlAll<InboxRowSql>(
    db,
    `SELECT id, account_id, account_label, source, kind, target_id, thread_id, channel_id,
            calendar_day, calendar_day_num, draft_ref, agent_client, sender,
            (SELECT it.sender_email FROM items it WHERE it.id = inbox_items.target_id AND it.account_id = inbox_items.account_id LIMIT 1) AS sender_email,
            title, snippet,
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

/** Reads mail items in specific triage states (e.g. `snoozed`, `settled`, `archived`). */
export function queryMailItemsByStates(
  db: DatabaseSync,
  states: ReadonlyArray<string>,
  accountId?: string,
): Array<InboxItemView> {
  if (states.length === 0) return [];
  const stateClause = states.map(() => "?").join(", ");
  const params: Array<string> = [...states];
  const accountClause = accountId !== undefined ? " AND i.account_id = ?" : "";
  if (accountId !== undefined) params.push(accountId);
  const rows = sqlAll<InboxRowSql>(
    db,
    `SELECT i.id, i.account_id, i.account_label, i.source, i.kind, i.target_id, i.thread_id, i.channel_id,
            i.calendar_day, i.calendar_day_num, i.draft_ref, i.agent_client, i.sender,
            (SELECT it.sender_email FROM items it WHERE it.id = i.target_id AND it.account_id = i.account_id LIMIT 1) AS sender_email,
            i.title, i.snippet,
            i.time_label, i.group_label, i.arrived_at, i.event_start_at, i.initials, i.tint, i.avatar_url,
            i.unread, i.flagged, i.overlap_cue, i.rev
     FROM inbox_items i
     JOIN accounts a ON a.id = i.account_id AND a.enabled = 1
     WHERE i.kind = 'mail' AND i.state IN (${stateClause})${accountClause}
     ORDER BY i.arrived_at DESC
     LIMIT 200`,
    ...params,
  );
  return rows.map(mapInboxRow);
}

/** Counts snoozed and settled/archived mail items for sidebar badges. */
export function queryMailBucketCounts(db: DatabaseSync): {
  readonly snoozedCount: number;
  readonly settledCount: number;
} {
  const snoozedCount =
    sqlGet<{ readonly c: number }>(
      db,
      `SELECT count(*) AS c
       FROM inbox_items i
       JOIN accounts a ON a.id = i.account_id AND a.enabled = 1
       WHERE i.kind = 'mail' AND i.state = 'snoozed'`,
    )?.c ?? 0;
  const settledCount =
    sqlGet<{ readonly c: number }>(
      db,
      `SELECT count(*) AS c
       FROM inbox_items i
       JOIN accounts a ON a.id = i.account_id AND a.enabled = 1
       WHERE i.kind = 'mail' AND i.state IN ('settled', 'archived')`,
    )?.c ?? 0;
  return { snoozedCount, settledCount };
}

/**
 * Reads one inbox item in any triage state by its own id or the id of a message in it, as long as
 * its account is turned on.
 */
export function queryInboxItemById(db: DatabaseSync, id: string): InboxItemView | undefined {
  const row = sqlGet<InboxRowSql & { readonly state: InboxTriageState }>(
    db,
    `SELECT i.*, (SELECT it.sender_email FROM items it WHERE it.id = i.target_id AND it.account_id = i.account_id LIMIT 1) AS sender_email
     FROM inbox_items i
     JOIN accounts a ON a.id = i.account_id AND a.enabled = 1
     WHERE i.id = ? OR i.thread_id = (SELECT thread_id FROM items WHERE id = ?)`,
    id,
    id,
  );
  return row === undefined ? undefined : { ...mapInboxRow(row), triageState: row.state };
}
