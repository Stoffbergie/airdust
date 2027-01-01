// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import type {
  AvatarTint,
  GlobalSearchResponse,
  SearchHitView,
  SourceKind,
} from "@airdust/contracts";
import { isChatSource } from "@airdust/shared/accounts/chatSources";
import { readTeamName } from "@airdust/shared/chat/chatPlace";

import { getMailReader } from "../appModules.ts";
import { findSenderAvatarUrl } from "../chat/store/list/chatAvatars.ts";
import { mergeFoundCopies, type RepeatedChats } from "../chat/store/list/repeatedChats.ts";
import type { UnstoredMail } from "../mailReading.ts";
import type { FindPictureUrl } from "../people/store/personPictures.ts";
import { type SearchNarrowing } from "./searchConditions.ts";
import {
  NAMES_SHOWN,
  readSharedTeamNames,
  nameFoundItem,
  resolveSearchTargetId,
  searchAttachments,
  searchChannels,
} from "./SearchEntityQueries.ts";
import { searchCalendarMatches } from "./SearchEventQuery.ts";
import { findItemRows, type FoundItemRow, mayHaveMore } from "./SearchItemQuery.ts";
import { isLimited, narrowSearch, readWholeAddress, type SearchLimits } from "./searchNarrowing.ts";
import { formatSearchRecencyTime, scoreSearchHit } from "./searchScoring.ts";
import { readSearchShelf } from "./searchShelf.ts";
import { correctSpelling } from "./SearchSpelling.ts";
import { foldText, parseSearchTerms, type SearchTerm } from "./searchText.ts";

const DEFAULT_HIT_LIMIT = 20;

/**
 * Options for executing a strictly account-scoped search query. A connection's search leaves out
 * locked notes and never corrects spelling, because the word list also holds words from hidden
 * text.
 */
export interface ScopedSearchOptions {
  readonly query: string;
  readonly allowedAccounts: ReadonlyArray<{
    readonly id: string;
    readonly seq: number;
    readonly source?: SourceKind | undefined;
  }>;
  readonly limit?: number | undefined;
  readonly isConnectionSearch?: boolean | undefined;
  /** What a connection limits its search to, besides words. */
  readonly limits?: SearchLimits | undefined;
  /** Whether to search the mail Apple Mail keeps besides what Airdust stored itself. */
  readonly includesUnstoredMail?: boolean | undefined;
  /** Whether to filter fixture calendar tones using `calendar.cals` config. */
  readonly isFixtureMode?: boolean | undefined;
  readonly isSuperseded?: (() => boolean) | undefined;
}

/** Shared inputs for every part of one search. */
export interface SearchContext {
  readonly db: DatabaseSync;
  readonly nowMs: number;
  readonly terms: ReadonlyArray<SearchTerm>;
  readonly foldedTerms: ReadonlyArray<string>;
  readonly isConnectionSearch: boolean;
  readonly isFixtureMode?: boolean | undefined;
  readonly sharedTeamNames: ReadonlySet<string>;
  readonly repeatedChats: RepeatedChats;
  readonly findPicture: FindPictureUrl;
  readonly narrowing?: SearchNarrowing | undefined;
  /** When the search began, as a moment of `performance.now()`. */
  readonly startedAt?: number | undefined;
}

function inferHitKind(source: string): SearchHitView["kind"] {
  if (source === "notes") return "note";
  if (source === "reminders") return "reminder";
  if (isChatSource(source)) return "channel";
  return "mail";
}

/**
 * Says who wrote something. A chat message has its team first in the window, so a long name cannot
 * hide it, and its sender first for connections.
 */
function describeOrigin(ctx: SearchContext, row: FoundItemRow): string {
  if (!isChatSource(row.source)) return `${row.sender_name} · ${row.source}`;
  const workspaceName = row.workspace_name ?? "";
  const team = readTeamName(row.source, workspaceName);
  const place = ctx.sharedTeamNames.has(team) ? workspaceName : team;
  return ctx.isConnectionSearch ? `${row.sender_name} · ${place}` : `${place} · ${row.sender_name}`;
}

function mapFtsRowToHit(ctx: SearchContext, row: FoundItemRow, rankIndex: number): SearchHitView {
  const isChat = isChatSource(row.source);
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
    atMs: ctx.isConnectionSearch ? row.created_at : undefined,
    mailThreadId: ctx.isConnectionSearch && row.source === "mail" ? row.thread_id : undefined,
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

function searchSinglePartition(
  ctx: SearchContext,
  account: ScopedSearchOptions["allowedAccounts"][number],
  terms: ReadonlyArray<SearchTerm>,
): Array<SearchHitView> {
  return findItemRows(ctx, account, terms).map((row, rankIndex) =>
    mapFtsRowToHit(ctx, row, rankIndex),
  );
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

function compareScores(a: SearchHitView, b: SearchHitView): number {
  return b.score - a.score;
}

/** The search of the window gives no times, so the scores decide there. */
function compareNewest(a: SearchHitView, b: SearchHitView): number {
  return (b.atMs ?? 0) - (a.atMs ?? 0) || compareScores(a, b);
}

/**
 * Orders by time what was found without words: what was, the newest first, and then what is to
 * come, the nearest first. Events alone are scored in the order to show them in.
 */
function compareInTime(
  hits: ReadonlyArray<SearchHitView>,
  nowMs: number,
): (a: SearchHitView, b: SearchHitView) => number {
  if (hits.every(({ kind }) => kind === "calendar")) return compareScores;
  const isAhead = ({ atMs = 0 }: SearchHitView) => atMs > nowMs;
  return (a, b) => {
    if (isAhead(a) !== isAhead(b)) return isAhead(a) ? 1 : -1;
    return isAhead(a) ? compareNewest(b, a) : compareNewest(a, b);
  };
}

/** Shows a conversation of mails once, by its best mail, or its newest in a search without words. */
function pickBestHits(
  ctx: SearchContext,
  hits: ReadonlyArray<SearchHitView>,
  limit: number,
): Array<SearchHitView> {
  const byId = new Map<string, SearchHitView>();
  const isWithoutWords = ctx.terms.length === 0;
  for (const hit of hits.toSorted(isWithoutWords ? compareNewest : compareScores)) {
    const id = hit.mailThreadId ?? hit.id;
    if (!byId.has(id)) byId.set(id, hit);
  }
  const shown = new Set(byId.values());
  const best = hits
    .filter((hit) => shown.has(hit))
    .toSorted(isWithoutWords ? compareInTime(hits, ctx.nowMs) : compareScores);
  return mergeFoundCopies(best, ctx.repeatedChats, (hit) => hit.channelId).slice(0, limit);
}

function buildSearchContext(
  db: DatabaseSync,
  terms: ReadonlyArray<SearchTerm>,
  accountIds: ReadonlyArray<string>,
  options: Pick<ScopedSearchOptions, "isConnectionSearch" | "isFixtureMode" | "limits">,
): SearchContext {
  const { repeatedChats, findPicture } = readSearchShelf(db);
  return {
    db,
    nowMs: Date.now(),
    terms,
    foldedTerms: terms.map((term) => foldText(term.text)),
    isConnectionSearch: options.isConnectionSearch === true,
    isFixtureMode: options.isFixtureMode === true,
    sharedTeamNames: accountIds.length > 0 ? readSharedTeamNames(db, accountIds) : new Set(),
    repeatedChats,
    findPicture,
    narrowing: options.limits && narrowSearch(db, accountIds, options.limits),
  };
}

const NO_MAIL: UnstoredMail = { hits: [], replaces: () => false };

function readEntityExtras(
  ctx: SearchContext,
  accountIds: ReadonlyArray<string>,
  { includesUnstoredMail, limits }: Pick<ScopedSearchOptions, "includesUnstoredMail" | "limits">,
  isSuperseded: () => boolean,
) {
  if (accountIds.length === 0) return { unstored: NO_MAIL, channels: [], attachments: [] };
  const kind = limits?.kind;
  const isPlain = !isLimited(limits) && kind !== "calendar" && kind !== "attachment";
  const hasFiles = kind === "attachment" || isPlain || (kind === undefined && ctx.terms.length > 0);
  const filesShown = kind === "attachment" ? NAMES_SHOWN.onlyFiles : NAMES_SHOWN.files;
  const unstored =
    includesUnstoredMail === true
      ? getMailReader().search.searchUnstored(ctx, accountIds, isSuperseded)
      : NO_MAIL;
  return {
    unstored,
    channels: isPlain ? searchChannels(ctx, accountIds) : [],
    attachments: hasFiles ? searchAttachments(ctx, accountIds, filesShown) : [],
  };
}

/** Keeps the kinds of result asked for, as Teams has chats and meetings. */
function keepKinds(
  hits: ReadonlyArray<SearchHitView>,
  limits: SearchLimits | undefined,
): ReadonlyArray<SearchHitView> {
  return hits.filter(
    ({ kind }) =>
      (limits?.kind === undefined || kind === limits.kind) &&
      (limits?.leavesOutEvents !== true || kind !== "calendar"),
  );
}

/** Keeps the mail of a whole address. The words of an address are also in a longer one. */
function keepSender(
  hits: ReadonlyArray<SearchHitView>,
  limits: SearchLimits | undefined,
): ReadonlyArray<SearchHitView> {
  const address = readWholeAddress(limits?.from);
  if (address === undefined) return hits;
  return hits.filter(
    ({ kind, senderEmail }) => kind !== "mail" || senderEmail?.toLowerCase() === address,
  );
}

/** What links start with. The words of a message that can be found have all links in it. */
const LINK_START = "http";

function cannotFind(terms: ReadonlyArray<SearchTerm>, options: ScopedSearchOptions): boolean {
  if (terms.length === 0 && !isLimited(options.limits)) return true;
  return options.isConnectionSearch === true && options.allowedAccounts.length === 0;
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
  const terms = [
    ...(options.limits?.hasLink === true ? parseSearchTerms(LINK_START) : []),
    ...parseSearchTerms(options.query),
  ];
  if (cannotFind(terms, options)) return emptyResponse;
  const ctx = buildSearchContext(db, terms, accountIds, options);
  const places = [searchCalendarMatches(ctx, accountIds)];
  for (const account of options.allowedAccounts) {
    if (isSuperseded()) return emptyResponse;
    places.push(searchSinglePartition(ctx, account, terms));
  }
  if (isSuperseded()) return emptyResponse;
  const { unstored, channels, attachments } = readEntityExtras(
    ctx,
    accountIds,
    options,
    isSuperseded,
  );
  places.push([...unstored.hits]);
  const ofKind = places.map((found) => keepKinds(found, options.limits));
  const hits = keepSender(ofKind.flat(), options.limits).filter((hit) => !unstored.replaces(hit));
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
    mayHaveMore: mayHaveMore(ctx, ofKind),
    channels,
    attachments,
  };
}
