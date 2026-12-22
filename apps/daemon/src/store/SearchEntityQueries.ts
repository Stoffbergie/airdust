import type { DatabaseSync } from "node:sqlite";

import type { SearchHitView } from "@airdust/contracts";
import { toPartitionTableName } from "@airdust/shared/accountKey";

import { sqlAll } from "./queryRows.ts";

interface RawCalendarSearchRow {
  readonly id: string;
  readonly account_id: string;
  readonly title: string;
  readonly description: string;
  readonly organizer_name: string;
  readonly day_of_month: number;
  readonly start_hour: number;
  readonly duration_minutes: number;
}

interface RawAttachmentSearchRow {
  readonly id: string;
  readonly filename: string;
  readonly mime_type: string;
  readonly size_bytes: number;
  readonly source: string;
  readonly item_id: string;
  readonly container_id: string | null;
  readonly inbox_id: string | null;
}

interface EntitySearchOptions {
  readonly query: string;
  readonly allowedAccounts: ReadonlyArray<{ readonly id: string; readonly seq: number }>;
  readonly skipHiddenChats?: boolean | undefined;
}

const VISIBLE_CHAT_IDS = "SELECT id FROM containers WHERE is_included = 1";

/** Searches account-scoped calendar events: the next ones first, then the latest past ones. */
export function searchCalendarMatches(
  db: DatabaseSync,
  query: string,
  accountIds: ReadonlyArray<string>,
  nowMs: number,
): Array<SearchHitView> {
  if (accountIds.length === 0) {
    return [];
  }
  const like = `%${query.trim().toLowerCase()}%`;
  const placeholders = accountIds.map(() => "?").join(", ");
  const rows = sqlAll<RawCalendarSearchRow>(
    db,
    `SELECT id, account_id, title, description, organizer_name, day_of_month, start_hour, duration_minutes
     FROM calendar_events
     WHERE account_id IN (${placeholders})
       AND (lower(title) LIKE ? OR lower(description) LIKE ? OR lower(organizer_name) LIKE ?)
     ORDER BY end_at < ?, abs(start_at - ?)
     LIMIT 6`,
    ...accountIds,
    like,
    like,
    like,
    nowMs,
    nowMs,
  );

  return rows.map((row, idx) => {
    const hh = String(Math.floor(row.start_hour)).padStart(2, "0");
    const mm = String(Math.round((row.start_hour % 1) * 60)).padStart(2, "0");
    return {
      id: row.id,
      kind: "calendar",
      source: "calendar",
      accountId: row.account_id,
      title: row.title,
      subtitle: `${row.organizer_name} · ${String(row.duration_minutes)} min`,
      snippet: row.description,
      time: `Day ${String(row.day_of_month)} · ${hh}:${mm}`,
      calendarDayNum: row.day_of_month,
      targetSection: "calendar",
      targetId: row.id,
      score: 0.11 - idx * 0.002,
    };
  });
}

function appendTrigramAttachments(
  db: DatabaseSync,
  options: EntitySearchOptions,
  attRows: Array<RawAttachmentSearchRow>,
): void {
  const { query, allowedAccounts, skipHiddenChats = false } = options;
  const safeTri = `"${query.trim().replace(/"/g, "")}"`;
  for (const acc of allowedAccounts) {
    const entTable = toPartitionTableName("ent", acc.seq);
    const triHits = sqlAll<{
      readonly label: string;
      readonly sub: string;
      readonly kind: string;
      readonly target_section: string;
      readonly target_id: string;
    }>(
      db,
      `SELECT label, sub, kind, target_section, target_id FROM ${entTable} WHERE ${entTable} MATCH ?
         ${skipHiddenChats ? `AND (target_section != 'chats' OR target_id IN (${VISIBLE_CHAT_IDS}))` : ""} LIMIT 4`,
      safeTri,
    );
    for (const hit of triHits) {
      if (hit.kind === "attachment") {
        attRows.push({
          id: `tri-${hit.target_id}`,
          filename: hit.label,
          mime_type: hit.sub,
          size_bytes: 0,
          source: hit.target_section === "chats" ? "teams" : "mail",
          item_id: hit.target_id,
          container_id: hit.target_id,
          inbox_id: null,
        });
      }
    }
  }
}

function mapAttachmentHit(a: RawAttachmentSearchRow) {
  const isChat = a.source === "teams" || a.source === "slack";
  const kb = Math.max(1, Math.round(a.size_bytes / 1024));
  const targetSection: "inbox" | "chats" = isChat ? "chats" : "inbox";
  return {
    id: a.id,
    name: a.filename,
    sizeLabel: kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${String(kb)} KB`,
    mimeType: a.mime_type,
    targetSection,
    targetId: isChat ? (a.container_id ?? a.item_id) : (a.inbox_id ?? a.item_id),
  };
}

/** Searches account-scoped chat channels and attachment filenames (with trigram fallback). */
export function searchEntityAttachmentsAndChannels(db: DatabaseSync, options: EntitySearchOptions) {
  const { query, allowedAccounts, skipHiddenChats = false } = options;
  const accountIds = allowedAccounts.map((acc) => acc.id);
  if (accountIds.length === 0) {
    return { channels: [], attachments: [] };
  }
  const like = `%${query.trim().toLowerCase()}%`;
  const ph = accountIds.map(() => "?").join(", ");
  const channelRows = sqlAll<{
    readonly id: string;
    readonly name: string;
    readonly topic: string;
    readonly workspace_name: string;
  }>(
    db,
    `SELECT id, name, topic, workspace_name FROM containers
     WHERE account_id IN (${ph}) AND kind = 'channel' AND (lower(name) LIKE ? OR lower(topic) LIKE ?)
       ${skipHiddenChats ? "AND is_included = 1" : ""} LIMIT 6`,
    ...accountIds,
    like,
    like,
  );
  const attRows = sqlAll<RawAttachmentSearchRow>(
    db,
    `SELECT a.id, a.filename, a.mime_type, a.size_bytes, a.source, a.item_id, a.container_id,
            (SELECT inb.id FROM inbox_items inb WHERE inb.thread_id = a.thread_id LIMIT 1) AS inbox_id
     FROM attachments a
     WHERE a.account_id IN (${ph}) AND lower(a.filename) LIKE ?
       ${skipHiddenChats ? `AND (a.source NOT IN ('teams', 'slack') OR a.container_id IN (${VISIBLE_CHAT_IDS}))` : ""}
     ORDER BY a.created_at DESC LIMIT 6`,
    ...accountIds,
    like,
  );
  if (query.trim().length >= 3 && attRows.length === 0) {
    appendTrigramAttachments(db, options, attRows);
  }
  return {
    channels: channelRows.map((c) => ({
      id: c.id,
      name: c.name,
      topic: c.topic,
      workspaceName: c.workspace_name,
    })),
    attachments: attRows.slice(0, 6).map(mapAttachmentHit),
  };
}
