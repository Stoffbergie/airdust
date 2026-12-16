// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import type {
  AvatarTint,
  GlobalSearchResponse,
  SearchHitView,
  SourceKind,
} from "@airdust/contracts";
import { toPartitionTableName } from "@airdust/shared/accountKey";

import { sqlAll } from "./queryRows.ts";
import {
  searchCalendarMatches,
  searchEntityAttachmentsAndChannels,
} from "./SearchEntityQueries.ts";

/** Options for executing a strictly account-scoped search query. */
export interface ScopedSearchOptions {
  readonly query: string;
  readonly allowedAccounts: ReadonlyArray<{ readonly id: string; readonly seq: number }>;
  readonly limit?: number | undefined;
}

interface RawFtsRow {
  readonly rowid: number;
  readonly id: string;
  readonly account_id: string;
  readonly source: string;
  readonly kind: string;
  readonly container_id: string | null;
  readonly inbox_id: string | null;
  readonly sender_name: string;
  readonly sender_initials: string;
  readonly sender_tint: string;
  readonly sender_avatar_url: string | null;
  readonly subject: string;
  readonly snippet: string;
  readonly created_at: number;
  readonly score?: number | undefined;
}

function buildFtsMatchExpression(rawQuery: string): string | undefined {
  const tokens = rawQuery
    .trim()
    .split(/\s+/)
    .map((tok) => tok.replace(/["'*():^]/g, ""))
    .filter((tok) => tok.length > 0);
  if (tokens.length === 0) {
    return undefined;
  }
  return tokens.map((tok) => (tok.length >= 3 ? `"${tok}"*` : `"${tok}"`)).join(" AND ");
}

function formatShortTime(ts: number): string {
  const date = new Date(ts);
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const mm = String(date.getUTCMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

function inferHitKind(source: string): SearchHitView["kind"] {
  if (source === "notes") {
    return "note";
  }
  if (source === "reminders") {
    return "reminder";
  }
  if (source === "teams" || source === "slack") {
    return "channel";
  }
  return "mail";
}

function mapFtsRowToHit(row: RawFtsRow, rankIndex: number): SearchHitView {
  const isChat = row.source === "teams" || row.source === "slack";
  const targetSection = isChat ? "chats" : "inbox";
  return {
    id: row.id,
    kind: inferHitKind(row.source),
    source: row.source as SourceKind,
    accountId: row.account_id,
    title: row.subject.length > 0 ? row.subject : row.snippet.slice(0, 60),
    subtitle: `${row.sender_name} · ${row.source}`,
    snippet: row.snippet,
    time: formatShortTime(row.created_at),
    initials: row.sender_initials,
    tint: row.sender_tint as AvatarTint,
    avatarUrl: row.sender_avatar_url ?? undefined,
    channelId: row.container_id ?? undefined,
    targetSection,
    targetId: isChat ? (row.container_id ?? row.id) : (row.inbox_id ?? row.id),
    score: 1 / (60 + rankIndex) + (row.score !== undefined ? Math.abs(row.score) * 0.01 : 0),
  };
}

const ITEM_COLS = `i.rowid, i.id, i.account_id, i.source, i.kind, i.container_id,
  (SELECT inb.id FROM inbox_items inb WHERE inb.thread_id = i.thread_id LIMIT 1) AS inbox_id,
  i.sender_name, i.sender_initials, i.sender_tint, i.sender_avatar_url,
  i.subject, i.snippet, i.created_at`;

function searchSinglePartition(
  db: DatabaseSync,
  account: { readonly id: string; readonly seq: number },
  ftsExpr: string,
): Array<SearchHitView> {
  const bodyTable = toPartitionTableName("body", account.seq);
  const headTable = toPartitionTableName("head", account.seq);
  const probe = sqlAll<{ readonly rowid: number }>(
    db,
    `SELECT rowid FROM ${bodyTable} WHERE ${bodyTable} MATCH ? LIMIT 501`,
    ftsExpr,
  );

  if (probe.length <= 500) {
    const rows = sqlAll<RawFtsRow>(
      db,
      `SELECT ${ITEM_COLS}, bm25(${bodyTable}) AS score
       FROM ${bodyTable}
       JOIN items i ON i.rowid = ${bodyTable}.rowid
       WHERE ${bodyTable} MATCH ? AND i.account_id = ?
       ORDER BY score
       LIMIT 20`,
      ftsExpr,
      account.id,
    );
    return rows.map((row, idx) => mapFtsRowToHit(row, idx));
  }

  const headRows = sqlAll<RawFtsRow>(
    db,
    `SELECT ${ITEM_COLS}
     FROM ${headTable}
     JOIN items i ON i.rowid = ${headTable}.rowid
     WHERE ${headTable} MATCH ? AND i.account_id = ?
     ORDER BY ${headTable}.rowid DESC
     LIMIT 20`,
    ftsExpr,
    account.id,
  );
  const bodyRows = sqlAll<RawFtsRow>(
    db,
    `SELECT ${ITEM_COLS}
     FROM ${bodyTable}
     JOIN items i ON i.rowid = ${bodyTable}.rowid
     WHERE ${bodyTable} MATCH ? AND i.account_id = ?
     ORDER BY ${bodyTable}.rowid DESC
     LIMIT 40`,
    ftsExpr,
    account.id,
  );

  const seen = new Set<number>();
  const merged: Array<RawFtsRow> = [];
  for (const candidate of [...headRows, ...bodyRows]) {
    if (!seen.has(candidate.rowid)) {
      seen.add(candidate.rowid);
      merged.push(candidate);
    }
  }
  merged.sort((a, b) => b.created_at - a.created_at);
  return merged.slice(0, 40).map((row, idx) => mapFtsRowToHit(row, idx));
}

/** Runs an isolated per-account cross-source search with zero cross-account BM25 leakage. */
export function runScopedSearch(
  db: DatabaseSync,
  options: ScopedSearchOptions,
): GlobalSearchResponse {
  const t0 = performance.now();
  const limit = options.limit ?? 12;
  const trimmed = options.query.trim();
  const accountIds = options.allowedAccounts.map((acc) => acc.id);

  if (trimmed.length === 0 || accountIds.length === 0) {
    return {
      query: options.query,
      durationMs: Number((performance.now() - t0).toFixed(2)),
      sourceCount: accountIds.length,
      related: [],
      channels: [],
      attachments: [],
    };
  }

  const ftsExpr = buildFtsMatchExpression(trimmed);
  const hits: Array<SearchHitView> = [];
  if (ftsExpr !== undefined) {
    for (const acc of options.allowedAccounts) {
      hits.push(...searchSinglePartition(db, acc, ftsExpr));
    }
  }
  hits.push(...searchCalendarMatches(db, trimmed, accountIds));
  hits.sort((a, b) => b.score - a.score);

  const uniqueHits: Array<SearchHitView> = [];
  const seenIds = new Set<string>();
  for (const hit of hits) {
    if (!seenIds.has(hit.id)) {
      seenIds.add(hit.id);
      uniqueHits.push(hit);
    }
    if (uniqueHits.length >= limit) {
      break;
    }
  }

  const extras = searchEntityAttachmentsAndChannels(db, trimmed, options.allowedAccounts);
  return {
    query: options.query,
    durationMs: Number((performance.now() - t0).toFixed(2)),
    sourceCount: options.allowedAccounts.length,
    bestMatch: uniqueHits[0],
    related: uniqueHits.slice(1),
    channels: extras.channels,
    attachments: extras.attachments,
  };
}
