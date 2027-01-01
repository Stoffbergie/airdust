import { toPartitionTableName } from "@airdust/shared/accounts/accountKey";

import { sqlAll } from "../../store/queryRows.ts";
import type { ChatSenderRow } from "../chat/store/list/chatAvatars.ts";
import { DELETED_FLAG } from "../chat/store/list/shownInChannel.ts";
import type { StoredMailIdentity } from "../mail/store/mailIdentity.ts";
import { buildRangeCondition, IS_NOT_UNSENT_SQL, limitItems } from "./searchConditions.ts";
import type { SearchContext } from "./SearchEngine.ts";
import { buildVisibleItemCondition } from "./SearchEntityQueries.ts";
import { buildFtsExpression, type SearchTerm } from "./searchText.ts";

const MAX_RANKED_MATCHES = 500;
const MAX_FOR_CONNECTION = 200;

/** How much is found in one place. A connection is given more of it than a window shows. */
export function limitFound(ctx: Pick<SearchContext, "isConnectionSearch">, usual: number): number {
  return ctx.isConnectionSearch ? MAX_FOR_CONNECTION : usual;
}

/** Whether some place may have more than a connection's search was given of it. */
export function mayHaveMore(
  ctx: Pick<SearchContext, "isConnectionSearch">,
  places: ReadonlyArray<ReadonlyArray<unknown>>,
): boolean {
  return ctx.isConnectionSearch && places.some((found) => found.length >= MAX_FOR_CONNECTION);
}

/** One stored message, note or reminder that a search found. */
export interface FoundItemRow extends StoredMailIdentity, ChatSenderRow {
  readonly rowid: number;
  readonly id: string;
  readonly thread_id: string;
  readonly source: string;
  readonly kind: string;
  readonly container_id: string | null;
  readonly parent_item_id: string | null;
  readonly workspace_name: string | null;
  readonly chat_name: string | null;
  readonly chat_kind: string | null;
  readonly inbox_id: string | null;
  readonly sender_name: string;
  readonly sender_initials: string;
  readonly sender_tint: string;
  readonly subject: string;
  readonly snippet: string;
  readonly reminder_is_all_day: number | null;
  readonly score?: number | undefined;
}

const ITEM_COLS = `i.rowid, i.id, i.thread_id, i.account_id, i.source, i.kind, i.external_id, i.global_key, i.container_id,
  i.parent_item_id,
  (SELECT c.workspace_name FROM containers c WHERE c.id = i.container_id) AS workspace_name,
  (SELECT c.name FROM containers c WHERE c.id = i.container_id) AS chat_name,
  (SELECT c.kind FROM containers c WHERE c.id = i.container_id) AS chat_kind,
  (SELECT inb.id FROM inbox_items inb WHERE inb.thread_id = i.thread_id LIMIT 1) AS inbox_id,
  i.sender_name, i.sender_email, i.sender_initials, i.sender_tint, i.sender_avatar_url,
  i.sender_subject_id, (i.flags_mask & 8) != 0 AS is_self,
  i.subject, i.snippet, i.created_at,
  (SELECT r.is_all_day FROM reminders_index r WHERE i.source = 'reminders' AND r.id = i.thread_id) AS reminder_is_all_day`;

function buildVisibleCondition(ctx: SearchContext): string {
  const isDeleted = `(i.flags_mask & ${String(DELETED_FLAG)}) != 0`;
  const visibleItem = `${buildVisibleItemCondition("i")} AND NOT ${isDeleted}`;
  const notLocked = `NOT EXISTS (
    SELECT 1 FROM notes_index locked_note
    WHERE locked_note.id = substr(i.id, 6) AND i.id = 'item-' || locked_note.id
      AND locked_note.locked = 1)`;
  return ctx.isConnectionSearch
    ? `${visibleItem} AND ${notLocked} AND ${IS_NOT_UNSENT_SQL}`
    : visibleItem;
}

function buildNarrowedExpression(
  ctx: SearchContext,
  accountId: string,
  terms: ReadonlyArray<SearchTerm>,
): string {
  const { sender = [], senderByAccount, isTitleOnly = false } = ctx.narrowing ?? {};
  const words = buildFtsExpression(terms);
  const inTitle = isTitleOnly ? `subject : (${words})` : words;
  const accountSenders = [...sender, ...(senderByAccount?.get(accountId) ?? [])];
  if (accountSenders.length === 0) return inTitle;
  const senderExpr = accountSenders
    .map((term) => buildFtsExpression([term]))
    .filter((expr) => expr !== "")
    .join(" OR ");
  if (senderExpr === "") return inTitle;
  const fromSender = `sender : (${senderExpr})`;
  return terms.length === 0 ? fromSender : `${fromSender} AND (${inTitle})`;
}

function buildRowCondition(ctx: SearchContext): string {
  const isInRange = buildRangeCondition("i.created_at", ctx.narrowing?.ranges);
  return `${isInRange} AND ${buildVisibleCondition(ctx)}`;
}

function queryNewestRows(
  ctx: SearchContext,
  table: string,
  ftsExpr: string,
  limit: number,
): Array<FoundItemRow> {
  const limited = limitItems(ctx);
  return sqlAll<FoundItemRow>(
    ctx.db,
    `SELECT ${ITEM_COLS} FROM ${table} CROSS JOIN items i ON i.rowid = ${table}.rowid
     WHERE ${table} MATCH ? ${limited.sql} AND ${buildRowCondition(ctx)}
     ORDER BY ${table}.rowid DESC LIMIT ?`,
    ftsExpr,
    ...limited.params,
    limit,
  );
}

/** Counts what matches, up to one more than can be ranked. */
function countMatches(ctx: SearchContext, bodyTable: string, ftsExpr: string): number {
  const isInRange = buildRangeCondition("i.created_at", ctx.narrowing?.ranges);
  const limited = limitItems(ctx);
  return sqlAll<{ readonly rowid: number }>(
    ctx.db,
    `SELECT ${bodyTable}.rowid FROM ${bodyTable} CROSS JOIN items i ON i.rowid = ${bodyTable}.rowid
     WHERE ${bodyTable} MATCH ? ${limited.sql} AND ${isInRange} LIMIT ?`,
    ftsExpr,
    ...limited.params,
    MAX_RANKED_MATCHES + 1,
  ).length;
}

function queryMostRelevantRows(
  ctx: SearchContext,
  bodyTable: string,
  ftsExpr: string,
): Array<FoundItemRow> {
  const limited = limitItems(ctx);
  return sqlAll<FoundItemRow>(
    ctx.db,
    `SELECT ${ITEM_COLS}, bm25(${bodyTable}) AS score FROM ${bodyTable}
     CROSS JOIN items i ON i.rowid = ${bodyTable}.rowid
     WHERE ${bodyTable} MATCH ? ${limited.sql} AND ${buildRowCondition(ctx)}
     ORDER BY score LIMIT 20`,
    ftsExpr,
    ...limited.params,
  );
}

/** Lists the newest of an account, for a search that names only a time or a kind of thing. */
function queryRowsWithoutWords(
  ctx: SearchContext,
  account: { readonly id: string; readonly source?: string | undefined },
  limit: number,
): Array<FoundItemRow> {
  const limited = limitItems(ctx);
  if (account.source !== "mail") {
    return sqlAll<FoundItemRow>(
      ctx.db,
      `SELECT ${ITEM_COLS} FROM items i
       WHERE i.account_id = ? ${limited.sql} AND ${buildRowCondition(ctx)}
       ORDER BY i.created_at DESC LIMIT ?`,
      account.id,
      ...limited.params,
      limit,
    );
  }
  return sqlAll<FoundItemRow>(
    ctx.db,
    `SELECT ${ITEM_COLS} FROM items i
     WHERE i.rowid IN (
       SELECT rowid FROM (
         SELECT i.rowid, ROW_NUMBER() OVER (
           PARTITION BY i.thread_id
           ORDER BY i.created_at DESC, i.rowid DESC
         ) AS rn
         FROM items i
         WHERE i.account_id = ? ${limited.sql} AND ${buildRowCondition(ctx)}
       )
       WHERE rn = 1
     )
     ORDER BY i.created_at DESC LIMIT ?`,
    account.id,
    ...limited.params,
    limit,
  );
}

/**
 * Finds what one account has for a search, the most relevant first and then the newest. The body
 * table also has every title and sender, so nothing there means nothing at all.
 */
export function findItemRows(
  ctx: SearchContext,
  account: { readonly id: string; readonly seq: number; readonly source?: string | undefined },
  terms: ReadonlyArray<SearchTerm>,
): Array<FoundItemRow> {
  const ftsExpr = buildNarrowedExpression(ctx, account.id, terms);
  if (ftsExpr === "") return queryRowsWithoutWords(ctx, account, limitFound(ctx, 40));
  const bodyTable = toPartitionTableName("body", account.seq);
  const headTable = toPartitionTableName("head", account.seq);
  const matchCount = countMatches(ctx, bodyTable, ftsExpr);
  if (matchCount === 0) return [];
  const canRank = matchCount <= MAX_RANKED_MATCHES;
  const rows = new Map<number, FoundItemRow>();
  for (const row of [
    ...(canRank ? queryMostRelevantRows(ctx, bodyTable, ftsExpr) : []),
    ...queryNewestRows(ctx, headTable, ftsExpr, 20),
    ...queryNewestRows(ctx, bodyTable, ftsExpr, limitFound(ctx, 40)),
  ]) {
    if (row.account_id !== account.id) continue;
    if (!rows.has(row.rowid)) rows.set(row.rowid, row);
  }
  return [...rows.values()];
}

/**
 * Tells which rows have the words in the names of their writer and chat, and none in the text. The
 * plus sign has SQLite go through the matches once, instead of searching again for every row.
 */
export function findRowsNamedOnly(
  ctx: SearchContext,
  account: { readonly seq: number },
  rows: ReadonlyArray<FoundItemRow>,
): ReadonlySet<number> {
  const bodyTable = toPartitionTableName("body", account.seq);
  const anyWord = ctx.terms.map((term) => buildFtsExpression([term])).join(" OR ");
  const rowids = rows.map(({ rowid }) => rowid);
  const named = sqlAll<{ readonly rowid: number }>(
    ctx.db,
    `SELECT rowid FROM ${bodyTable}
     WHERE ${bodyTable} MATCH ? AND rowid BETWEEN ? AND ?
       AND +rowid IN (SELECT value FROM json_each(?))`,
    `{subject sender} : (${buildFtsExpression(ctx.terms)}) NOT body : (${anyWord})`,
    Math.min(...rowids),
    Math.max(...rowids),
    JSON.stringify(rowids),
  );
  return new Set(named.map(({ rowid }) => rowid));
}
