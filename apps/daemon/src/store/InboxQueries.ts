import type { DatabaseSync } from "node:sqlite";

import type {
  AvatarTint,
  InboxItemKind,
  InboxItemView,
  InboxTriageState,
  SourceKind,
} from "@airdust/contracts";
import { formatClock, formatDayLabel } from "@airdust/shared/inboxTime";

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
  readonly state: string;
  readonly snoozed_until: number | null;
  readonly woke_at: number | null;
}

const KINDS_DATED_BY_ARRIVAL = new Set(["mail", "channel", "agent"]);
const DATED_BY_ARRIVAL_SQL = [...KINDS_DATED_BY_ARRIVAL].map((kind) => `'${kind}'`).join(", ");
const CAME_AT_SQL = `CASE WHEN kind IN (${DATED_BY_ARRIVAL_SQL}, 'reminder')
  THEN MAX(arrived_at, IFNULL(woke_at, 0)) ELSE IFNULL(woke_at, arrived_at) END`;

function describeInboxTime(
  row: InboxRowSql,
  nowMs: number | undefined,
): { readonly group: string; readonly time: string } {
  if (nowMs === undefined) return { group: row.group_label, time: row.time_label };
  if (row.state === "snoozed" && row.snoozed_until !== null) {
    return {
      group: formatDayLabel(row.snoozed_until, nowMs),
      time: formatClock(row.snoozed_until),
    };
  }
  const wokeAt = row.state === "open" ? row.woke_at : null;
  if (KINDS_DATED_BY_ARRIVAL.has(row.kind)) {
    const shownAt = Math.min(nowMs, Math.max(row.arrived_at, wokeAt ?? 0));
    return { group: formatDayLabel(shownAt, nowMs), time: formatClock(shownAt) };
  }
  if (wokeAt !== null) {
    const cameAt = row.kind === "reminder" ? Math.max(row.arrived_at, wokeAt) : wokeAt;
    return { group: formatDayLabel(cameAt, nowMs), time: row.time_label };
  }
  return { group: row.group_label, time: row.time_label };
}

function mapInboxRow(row: InboxRowSql, liveNowMs: number | undefined): InboxItemView {
  const shown = describeInboxTime(row, liveNowMs);
  return {
    id: row.id,
    kind: row.kind as InboxItemKind,
    source: row.source as SourceKind,
    accountId: row.account_id,
    account: row.account_label,
    group: shown.group,
    sender: row.sender,
    senderEmail: row.sender_email ?? undefined,
    title: row.title,
    snippet: row.snippet,
    time: shown.time,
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

const INBOX_SELECT = `
  SELECT i.id, i.account_id, i.account_label, i.source, i.kind, i.target_id, i.thread_id,
         i.channel_id, i.calendar_day, i.calendar_day_num, i.draft_ref, i.agent_client, i.sender,
         (SELECT it.sender_email FROM items it WHERE it.id = i.target_id AND it.account_id = i.account_id LIMIT 1) AS sender_email,
         i.title, i.snippet, i.time_label, i.group_label, i.arrived_at, i.event_start_at,
         i.initials, i.tint, i.avatar_url, i.unread, i.flagged, i.overlap_cue, i.rev, i.state,
         t.snoozed_until, t.woke_at
  FROM inbox_items i LEFT JOIN local_triage_intent t ON t.inbox_id = i.id`;

/** Reads Unified Inbox items newest first, counting a woken item as new when it came back. */
export function queryInboxItems(
  db: DatabaseSync,
  options: {
    readonly includeSettled?: boolean;
    readonly accountIds?: ReadonlyArray<string>;
    readonly skipHiddenChats?: boolean;
    readonly liveNowMs?: number | undefined;
  },
): Array<InboxItemView> {
  const whereParts: Array<string> = [];
  const params: Array<string> = [];
  if (options.includeSettled !== true) {
    whereParts.push("i.state = 'open'");
  }
  if (options.accountIds !== undefined) {
    if (options.accountIds.length === 0) {
      return [];
    }
    whereParts.push(`i.account_id IN (${options.accountIds.map(() => "?").join(", ")})`);
    params.push(...options.accountIds);
  }
  if (options.skipHiddenChats === true) {
    whereParts.push(
      `((i.channel_id IS NULL AND i.kind != 'channel') OR EXISTS (
         SELECT 1 FROM containers c
         WHERE c.id = i.channel_id AND c.account_id = i.account_id AND c.is_included = 1))`,
    );
  }
  const whereClause = whereParts.length > 0 ? `WHERE ${whereParts.join(" AND ")}` : "";
  const rows = sqlAll<InboxRowSql>(
    db,
    `${INBOX_SELECT} ${whereClause}
     ORDER BY ${CAME_AT_SQL} DESC
     LIMIT 200`,
    ...params,
  );
  return rows.map((row) => mapInboxRow(row, options.liveNowMs));
}

/** Reads mail items in specific triage states, with snoozed items in the order they come back. */
export function queryMailItemsByStates(
  db: DatabaseSync,
  options: {
    readonly states: ReadonlyArray<string>;
    readonly accountId?: string | undefined;
    readonly liveNowMs?: number | undefined;
  },
): Array<InboxItemView> {
  const { states, accountId } = options;
  if (states.length === 0) return [];
  const params: Array<string> = [...states];
  const accountClause = accountId !== undefined ? " AND i.account_id = ?" : "";
  if (accountId !== undefined) params.push(accountId);
  const rows = sqlAll<InboxRowSql>(
    db,
    `${INBOX_SELECT}
     JOIN accounts a ON a.id = i.account_id AND a.enabled = 1
     WHERE i.kind = 'mail' AND i.state IN (${states.map(() => "?").join(", ")})${accountClause}
     ORDER BY CASE WHEN i.state = 'snoozed' THEN t.snoozed_until END ASC, i.arrived_at DESC
     LIMIT 200`,
    ...params,
  );
  return rows.map((row) => mapInboxRow(row, options.liveNowMs));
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
export function queryInboxItemById(
  db: DatabaseSync,
  options: { readonly id: string; readonly liveNowMs: number | undefined },
): InboxItemView | undefined {
  const row = sqlGet<InboxRowSql & { readonly state: InboxTriageState }>(
    db,
    `${INBOX_SELECT}
     JOIN accounts a ON a.id = i.account_id AND a.enabled = 1
     WHERE i.id = ? OR i.thread_id = (SELECT thread_id FROM items WHERE id = ?)`,
    options.id,
    options.id,
  );
  return row === undefined
    ? undefined
    : { ...mapInboxRow(row, options.liveNowMs), triageState: row.state };
}
