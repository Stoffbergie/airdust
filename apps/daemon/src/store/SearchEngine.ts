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
import { formatSearchRecencyTime, scoreFuzzyCandidate, scoreSearchHit } from "./searchScoring.ts";

/** Options for executing a strictly account-scoped search query. */
export interface ScopedSearchOptions {
  readonly query: string;
  readonly allowedAccounts: ReadonlyArray<{ readonly id: string; readonly seq: number }>;
  readonly limit?: number | undefined;
  readonly skipHiddenChats?: boolean | undefined;
  readonly isSuperseded?: (() => boolean) | undefined;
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
  readonly sender_email: string;
  readonly sender_initials: string;
  readonly sender_tint: string;
  readonly sender_avatar_url: string | null;
  readonly subject: string;
  readonly snippet: string;
  readonly created_at: number;
  readonly score?: number | undefined;
}

interface SearchContext {
  readonly db: DatabaseSync;
  readonly nowMs: number;
  readonly queryLower: string;
  readonly chatFilter: string;
}

const VISIBLE_CHATS_ONLY = `AND (i.source NOT IN ('teams', 'slack')
  OR i.container_id IN (SELECT id FROM containers WHERE is_included = 1))`;

function buildChatFilter(options: ScopedSearchOptions): string {
  return options.skipHiddenChats === true ? VISIBLE_CHATS_ONLY : "";
}

function buildFtsMatchExpression(rawQuery: string): string | undefined {
  const tokens = rawQuery
    .trim()
    .split(/\s+/)
    .map((tok) => tok.replace(/["'*():^]/g, ""))
    .filter((tok) => tok.length > 0);
  if (tokens.length === 0) return undefined;
  return tokens.map((tok) => (tok.length >= 3 ? `"${tok}"*` : `"${tok}"`)).join(" AND ");
}

function inferHitKind(source: string): SearchHitView["kind"] {
  if (source === "notes") return "note";
  if (source === "reminders") return "reminder";
  if (source === "teams" || source === "slack") return "channel";
  return "mail";
}

function mapFtsRowToHit(args: {
  readonly row: RawFtsRow;
  readonly rankIndex: number;
  readonly nowMs: number;
  readonly queryLower: string;
  readonly overrideScore?: number | undefined;
}): SearchHitView {
  const { row, rankIndex, nowMs, queryLower, overrideScore } = args;
  const isChat = row.source === "teams" || row.source === "slack";
  const targetSection = isChat ? "chats" : "inbox";
  const title = row.subject.length > 0 ? row.subject : row.snippet.slice(0, 60);
  return {
    id: row.id,
    kind: inferHitKind(row.source),
    source: row.source as SourceKind,
    accountId: row.account_id,
    title,
    subtitle: `${row.sender_name} · ${row.source}`,
    snippet: row.snippet,
    time: formatSearchRecencyTime(row.created_at, nowMs),
    initials: row.sender_initials,
    tint: row.sender_tint as AvatarTint,
    avatarUrl: row.sender_avatar_url ?? undefined,
    senderEmail: row.sender_email.length > 0 ? row.sender_email : undefined,
    channelId: row.container_id ?? undefined,
    targetSection,
    targetId: isChat ? (row.container_id ?? row.id) : (row.inbox_id ?? row.id),
    score:
      overrideScore ??
      scoreSearchHit({
        rankIndex,
        bm25: row.score,
        createdAt: row.created_at,
        nowMs,
        queryLower,
        title,
        sender: row.sender_name,
      }),
  };
}

const ITEM_COLS = `i.rowid, i.id, i.account_id, i.source, i.kind, i.container_id,
  (SELECT inb.id FROM inbox_items inb WHERE inb.thread_id = i.thread_id LIMIT 1) AS inbox_id,
  i.sender_name, i.sender_email, i.sender_initials, i.sender_tint, i.sender_avatar_url,
  i.subject, i.snippet, i.created_at`;

function queryLargePartitionRows(
  { db, chatFilter }: SearchContext,
  accountId: string,
  tables: { readonly head: string; readonly body: string },
  ftsExpr: string,
): Array<RawFtsRow> {
  const headRows = sqlAll<RawFtsRow>(
    db,
    `SELECT ${ITEM_COLS} FROM ${tables.head} JOIN items i ON i.rowid = ${tables.head}.rowid
     WHERE ${tables.head} MATCH ? AND i.account_id = ? ${chatFilter} ORDER BY ${tables.head}.rowid DESC LIMIT 20`,
    ftsExpr,
    accountId,
  );
  const bodyRows = sqlAll<RawFtsRow>(
    db,
    `SELECT ${ITEM_COLS} FROM ${tables.body} JOIN items i ON i.rowid = ${tables.body}.rowid
     WHERE ${tables.body} MATCH ? AND i.account_id = ? ${chatFilter} ORDER BY ${tables.body}.rowid DESC LIMIT 40`,
    ftsExpr,
    accountId,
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
  return merged.slice(0, 40);
}

function searchSinglePartition(
  ctx: SearchContext,
  account: { readonly id: string; readonly seq: number },
  ftsExpr: string,
): Array<SearchHitView> {
  const bodyTable = toPartitionTableName("body", account.seq);
  const headTable = toPartitionTableName("head", account.seq);
  const probe = sqlAll<{ readonly rowid: number }>(
    ctx.db,
    `SELECT rowid FROM ${bodyTable} WHERE ${bodyTable} MATCH ? LIMIT 501`,
    ftsExpr,
  );
  const rows =
    probe.length <= 500
      ? sqlAll<RawFtsRow>(
          ctx.db,
          `SELECT ${ITEM_COLS}, bm25(${bodyTable}) AS score FROM ${bodyTable}
           JOIN items i ON i.rowid = ${bodyTable}.rowid
           WHERE ${bodyTable} MATCH ? AND i.account_id = ? ${ctx.chatFilter} ORDER BY score LIMIT 20`,
          ftsExpr,
          account.id,
        )
      : queryLargePartitionRows(ctx, account.id, { head: headTable, body: bodyTable }, ftsExpr);
  return rows.map((row, rankIndex) =>
    mapFtsRowToHit({ row, rankIndex, nowMs: ctx.nowMs, queryLower: ctx.queryLower }),
  );
}

function searchFuzzyFallback(
  ctx: SearchContext,
  accountIds: ReadonlyArray<string>,
  excludeIds: ReadonlySet<string>,
  requireStrongMatch: boolean,
): Array<SearchHitView> {
  if (accountIds.length === 0) return [];
  const ph = accountIds.map(() => "?").join(", ");
  const recent = sqlAll<RawFtsRow>(
    ctx.db,
    `SELECT ${ITEM_COLS} FROM items i WHERE i.account_id IN (${ph}) ${ctx.chatFilter} ORDER BY i.created_at DESC LIMIT 120`,
    ...accountIds,
  );
  const scored: Array<SearchHitView> = [];
  for (let i = 0; i < recent.length; i += 1) {
    const row = recent[i];
    if (row === undefined || excludeIds.has(row.id)) continue;
    const overrideScore = scoreFuzzyCandidate({
      queryLower: ctx.queryLower,
      haystack: `${row.subject} ${row.sender_name} ${row.sender_email} ${row.snippet}`,
      createdAt: row.created_at,
      nowMs: ctx.nowMs,
      requireStrongMatch,
    });
    if (overrideScore === null) continue;
    scored.push(
      mapFtsRowToHit({
        row,
        rankIndex: i,
        nowMs: ctx.nowMs,
        queryLower: ctx.queryLower,
        overrideScore,
      }),
    );
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 6);
}

function pickBestHits(hits: ReadonlyArray<SearchHitView>, limit: number): Array<SearchHitView> {
  const byId = new Map<string, SearchHitView>();
  for (const hit of [...hits].sort((a, b) => b.score - a.score)) {
    if (!byId.has(hit.id)) byId.set(hit.id, hit);
  }
  return [...byId.values()].slice(0, limit);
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
  const isSuperseded = options.isSuperseded ?? (() => false);
  const emptyResponse: GlobalSearchResponse = {
    query: options.query,
    durationMs: 0,
    sourceCount: accountIds.length,
    related: [],
    channels: [],
    attachments: [],
  };
  if (trimmed.length === 0 || accountIds.length === 0) return emptyResponse;
  const ctx: SearchContext = {
    db,
    nowMs: Date.now(),
    queryLower: trimmed.toLowerCase(),
    chatFilter: buildChatFilter(options),
  };
  const ftsExpr = buildFtsMatchExpression(trimmed);
  const hits: Array<SearchHitView> = [];
  if (ftsExpr !== undefined) {
    for (const acc of options.allowedAccounts) {
      if (isSuperseded()) return emptyResponse;
      hits.push(...searchSinglePartition(ctx, acc, ftsExpr));
    }
  }
  if (isSuperseded()) return emptyResponse;
  hits.push(...searchCalendarMatches(db, trimmed, accountIds, ctx.nowMs));
  if (hits.length < 4) {
    hits.push(
      ...searchFuzzyFallback(ctx, accountIds, new Set(hits.map((h) => h.id)), hits.length > 0),
    );
  }
  const bestHits = pickBestHits(hits, limit);
  const extras = searchEntityAttachmentsAndChannels(db, options);
  return {
    query: options.query,
    durationMs: Number((performance.now() - t0).toFixed(2)),
    sourceCount: options.allowedAccounts.length,
    bestMatch: bestHits[0],
    related: bestHits.slice(1),
    channels: extras.channels,
    attachments: extras.attachments,
  };
}
