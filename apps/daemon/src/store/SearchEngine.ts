// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import type {
  AvatarTint,
  GlobalSearchResponse,
  SearchHitView,
  SourceKind,
} from "@airdust/contracts";
import { toPartitionTableName } from "@airdust/shared/accountKey";
import { readTeamName } from "@airdust/shared/chatPlace";

import type { StoredMailIdentity } from "../adapters/mail/mailIdentity.ts";
import { type ChatSenderRow, findSenderAvatarUrl } from "./chatAvatars.ts";
import { type FindPictureUrl, readPictureUrls } from "./personPictures.ts";
import { sqlAll } from "./queryRows.ts";
import { mergeFoundCopies, readRepeatedChats, type RepeatedChats } from "./repeatedChats.ts";
import {
  buildVisibleItemCondition,
  readSharedTeamNames,
  nameFoundItem,
  resolveSearchTargetId,
  searchAttachments,
  searchCalendarMatches,
  searchChannels,
} from "./SearchEntityQueries.ts";
import { searchUnstoredMail } from "./SearchMailQuery.ts";
import { formatSearchRecencyTime, scoreSearchHit } from "./searchScoring.ts";
import { correctSpelling } from "./SearchSpelling.ts";
import { buildFtsExpression, foldText, parseSearchTerms, type SearchTerm } from "./searchText.ts";

const MAX_RANKED_MATCHES = 500;
const DEFAULT_HIT_LIMIT = 20;

/**
 * Options for executing a strictly account-scoped search query. A connection's search leaves out
 * locked notes and never corrects spelling, because the word list also holds words from hidden
 * text.
 */
export interface ScopedSearchOptions {
  readonly query: string;
  readonly allowedAccounts: ReadonlyArray<{ readonly id: string; readonly seq: number }>;
  readonly limit?: number | undefined;
  readonly isConnectionSearch?: boolean | undefined;
  /** Whether to search the mail Apple Mail keeps besides what Airdust stored itself. */
  readonly includesUnstoredMail?: boolean | undefined;
  readonly isSuperseded?: (() => boolean) | undefined;
}

interface RawFtsRow extends StoredMailIdentity, ChatSenderRow {
  readonly rowid: number;
  readonly id: string;
  readonly source: string;
  readonly kind: string;
  readonly container_id: string | null;
  readonly parent_item_id: string | null;
  readonly workspace_name: string | null;
  readonly chat_name: string | null;
  readonly inbox_id: string | null;
  readonly sender_name: string;
  readonly sender_initials: string;
  readonly sender_tint: string;
  readonly subject: string;
  readonly snippet: string;
  readonly score?: number | undefined;
}

/** Shared inputs for every part of one search. */
export interface SearchContext {
  readonly db: DatabaseSync;
  readonly nowMs: number;
  readonly terms: ReadonlyArray<SearchTerm>;
  readonly foldedTerms: ReadonlyArray<string>;
  readonly isConnectionSearch: boolean;
  readonly sharedTeamNames: ReadonlySet<string>;
  readonly repeatedChats: RepeatedChats;
  readonly findPicture: FindPictureUrl;
}

function inferHitKind(source: string): SearchHitView["kind"] {
  if (source === "notes") return "note";
  if (source === "reminders") return "reminder";
  if (source === "teams" || source === "slack") return "channel";
  return "mail";
}

/**
 * Says who wrote something. A chat message has its team first in the window, so a long name cannot
 * hide it, and its sender first for connections.
 */
function describeOrigin(ctx: SearchContext, row: RawFtsRow): string {
  if (row.source !== "teams" && row.source !== "slack") return `${row.sender_name} · ${row.source}`;
  const workspaceName = row.workspace_name ?? "";
  const team = readTeamName(row.source, workspaceName);
  const place = ctx.sharedTeamNames.has(team) ? workspaceName : team;
  return ctx.isConnectionSearch ? `${row.sender_name} · ${place}` : `${place} · ${row.sender_name}`;
}

function mapFtsRowToHit(ctx: SearchContext, row: RawFtsRow, rankIndex: number): SearchHitView {
  const isChat = row.source === "teams" || row.source === "slack";
  const targetSection = isChat ? "chats" : "inbox";
  const title = (isChat ? row.chat_name : row.subject) || row.snippet.slice(0, 60);
  return {
    id: nameFoundItem(ctx, row),
    kind: inferHitKind(row.source),
    source: row.source as SourceKind,
    accountId: row.account_id,
    title,
    subtitle: describeOrigin(ctx, row),
    snippet: row.snippet,
    time: formatSearchRecencyTime(row.created_at, ctx.nowMs),
    initials: row.sender_initials,
    tint: row.sender_tint as AvatarTint,
    avatarUrl: findSenderAvatarUrl(ctx.findPicture, row),
    senderEmail: row.sender_email.length > 0 ? row.sender_email : undefined,
    channelId: row.container_id ?? undefined,
    threadParentId: row.parent_item_id ?? undefined,
    targetSection,
    targetId: resolveSearchTargetId({ ...row, item_id: row.id }),
    score: scoreSearchHit({
      rankIndex,
      bm25: row.score,
      createdAt: row.created_at,
      nowMs: ctx.nowMs,
      foldedTerms: ctx.foldedTerms,
      title,
      sender: row.sender_name,
    }),
  };
}

const ITEM_COLS = `i.rowid, i.id, i.account_id, i.source, i.kind, i.external_id, i.global_key, i.container_id,
  i.parent_item_id,
  (SELECT c.workspace_name FROM containers c WHERE c.id = i.container_id) AS workspace_name,
  (SELECT c.name FROM containers c WHERE c.id = i.container_id) AS chat_name,
  (SELECT inb.id FROM inbox_items inb WHERE inb.thread_id = i.thread_id LIMIT 1) AS inbox_id,
  i.sender_name, i.sender_email, i.sender_initials, i.sender_tint, i.sender_avatar_url,
  i.sender_subject_id, (i.flags_mask & 8) != 0 AS is_self,
  i.subject, i.snippet, i.created_at`;

const NOT_A_LOCKED_NOTE = `i.id NOT IN (SELECT 'item-' || id FROM notes_index WHERE locked = 1)`;

function buildVisibleCondition(ctx: SearchContext): string {
  const visibleItem = buildVisibleItemCondition("i");
  return ctx.isConnectionSearch ? `${visibleItem} AND ${NOT_A_LOCKED_NOTE}` : visibleItem;
}

function queryNewestRows(
  ctx: SearchContext,
  table: string,
  ftsExpr: string,
  limit: number,
): Array<RawFtsRow> {
  return sqlAll<RawFtsRow>(
    ctx.db,
    `SELECT ${ITEM_COLS} FROM ${table} CROSS JOIN items i ON i.rowid = ${table}.rowid
     WHERE ${table} MATCH ? AND ${buildVisibleCondition(ctx)}
     ORDER BY ${table}.rowid DESC LIMIT ?`,
    ftsExpr,
    limit,
  );
}

function queryMostRelevantRows(
  ctx: SearchContext,
  bodyTable: string,
  ftsExpr: string,
): Array<RawFtsRow> {
  const matches = sqlAll<{ readonly rowid: number }>(
    ctx.db,
    `SELECT rowid FROM ${bodyTable} WHERE ${bodyTable} MATCH ? LIMIT ?`,
    ftsExpr,
    MAX_RANKED_MATCHES + 1,
  );
  if (matches.length > MAX_RANKED_MATCHES) return [];
  return sqlAll<RawFtsRow>(
    ctx.db,
    `SELECT ${ITEM_COLS}, bm25(${bodyTable}) AS score FROM ${bodyTable}
     CROSS JOIN items i ON i.rowid = ${bodyTable}.rowid
     WHERE ${bodyTable} MATCH ? AND ${buildVisibleCondition(ctx)} ORDER BY score LIMIT 20`,
    ftsExpr,
  );
}

function searchSinglePartition(
  ctx: SearchContext,
  account: { readonly id: string; readonly seq: number },
  terms: ReadonlyArray<SearchTerm>,
): Array<SearchHitView> {
  const bodyTable = toPartitionTableName("body", account.seq);
  const headTable = toPartitionTableName("head", account.seq);
  const ftsExpr = buildFtsExpression(terms);
  const rows = new Map<number, RawFtsRow>();
  for (const row of [
    ...queryMostRelevantRows(ctx, bodyTable, ftsExpr),
    ...queryNewestRows(ctx, headTable, ftsExpr, 20),
    ...queryNewestRows(ctx, bodyTable, ftsExpr, 40),
  ]) {
    if (row.account_id !== account.id) continue;
    if (!rows.has(row.rowid)) rows.set(row.rowid, row);
  }
  return [...rows.values()].map((row, rankIndex) => mapFtsRowToHit(ctx, row, rankIndex));
}

function searchWithCorrectedSpelling(
  ctx: SearchContext,
  accounts: ScopedSearchOptions["allowedAccounts"],
  terms: ReadonlyArray<SearchTerm>,
): { readonly hits: Array<SearchHitView>; readonly correctedQuery: string | undefined } {
  const spellings = new Set<string>();
  const hits = accounts.flatMap((account) => {
    const corrected = correctSpelling(ctx.db, account.seq, terms);
    if (corrected === undefined) return [];
    const foldedTerms = corrected.map((term) => foldText(term.text));
    const found = searchSinglePartition({ ...ctx, foldedTerms }, account, corrected);
    if (found.length > 0) spellings.add(corrected.map((term) => term.text).join(" "));
    return found;
  });
  return { hits, correctedQuery: spellings.size > 0 ? [...spellings].join(" or ") : undefined };
}

function pickBestHits(
  ctx: SearchContext,
  hits: ReadonlyArray<SearchHitView>,
  limit: number,
): Array<SearchHitView> {
  const byId = new Map<string, SearchHitView>();
  for (const hit of hits.toSorted((a, b) => b.score - a.score)) {
    if (!byId.has(hit.id)) byId.set(hit.id, hit);
  }
  const best = [...byId.values()];
  return mergeFoundCopies(best, ctx.repeatedChats, (hit) => hit.channelId).slice(0, limit);
}

/** Runs an isolated per-account cross-source search with zero cross-account BM25 leakage. */
export function runScopedSearch(
  db: DatabaseSync,
  options: ScopedSearchOptions,
): GlobalSearchResponse {
  const t0 = performance.now();
  const limit = options.limit ?? DEFAULT_HIT_LIMIT;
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
  const terms = parseSearchTerms(options.query);
  if (terms.length === 0 || accountIds.length === 0) return emptyResponse;
  const foldedTerms = terms.map((term) => foldText(term.text));
  const ctx: SearchContext = {
    db,
    nowMs: Date.now(),
    terms,
    foldedTerms,
    isConnectionSearch: options.isConnectionSearch === true,
    sharedTeamNames: readSharedTeamNames(db, accountIds),
    repeatedChats: readRepeatedChats(db),
    findPicture: readPictureUrls(db),
  };
  const hits = searchCalendarMatches(ctx, accountIds);
  for (const account of options.allowedAccounts) {
    if (isSuperseded()) return emptyResponse;
    hits.push(...searchSinglePartition(ctx, account, terms));
  }
  if (isSuperseded()) return emptyResponse;
  if (options.includesUnstoredMail === true) {
    hits.push(...searchUnstoredMail(ctx, accountIds, isSuperseded));
  }
  const channels = searchChannels(ctx, accountIds);
  const attachments = searchAttachments(ctx, accountIds);
  const hasNoMatch = hits.length + channels.length + attachments.length === 0;
  const corrected =
    hasNoMatch && !ctx.isConnectionSearch
      ? searchWithCorrectedSpelling(ctx, options.allowedAccounts, terms)
      : undefined;
  const bestHits = pickBestHits(ctx, corrected?.hits ?? hits, limit);
  return {
    query: options.query,
    correctedQuery: corrected?.correctedQuery,
    durationMs: Number((performance.now() - t0).toFixed(2)),
    sourceCount: accountIds.length,
    bestMatch: bestHits[0],
    related: bestHits.slice(1),
    channels,
    attachments,
  };
}
