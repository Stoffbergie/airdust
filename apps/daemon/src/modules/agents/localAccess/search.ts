import type { ScopedDb } from "../scoped/ScopedDb.ts";
import { SEARCH_KINDS, type SearchRequest } from "../scoped/scopedSearch.ts";
import { ArgumentError, readChoice, readDate, readPage, readText } from "./callArguments.ts";
import { describeSearch } from "./describeUse.ts";
import type { Operation } from "./ScopeGuard.ts";

const ALWAYS = { fromMs: 0, toMs: Number.MAX_SAFE_INTEGER };

function readRange(params: Record<string, unknown>): SearchRequest["range"] {
  const after = readDate(params, "after");
  const before = readDate(params, "before");
  if (after === undefined && before === undefined) return undefined;
  const range = { fromMs: after ?? ALWAYS.fromMs, toMs: before ?? ALWAYS.toMs };
  if (range.toMs > range.fromMs) return range;
  throw new ArgumentError("before has to be a later date than after");
}

function readSender(params: Record<string, unknown>): string | undefined {
  const from = readText(params, "from");
  if (from === "") return undefined;
  if (/[\p{L}\p{N}]/u.test(from)) return from;
  throw new ArgumentError("from has to be the name or address of a person");
}

function readSearch(scoped: ScopedDb, params: Record<string, unknown>): SearchRequest {
  const query = readText(params, "query");
  const from = readSender(params);
  const kind = readChoice(params, "kind", SEARCH_KINDS);
  const accountId = readChoice(
    params,
    "account",
    scoped.accounts.map(({ id }) => id),
  );
  const accountIds = accountId === undefined ? undefined : [accountId];
  const isAnyTime = query === "" && from === undefined && (kind ?? accountIds) !== undefined;
  const range = readRange(params) ?? (isAnyTime ? ALWAYS : undefined);
  if (query === "" && from === undefined && range === undefined) {
    throw new ArgumentError("Give words to search for in query, or a person in from, or a date");
  }
  return { query, from, range, kind, accountIds, page: readPage(params) };
}

/** Searches for words, a person or a time in what the connection may read. */
export const search: Operation = async (scoped, params) => {
  const request = readSearch(scoped, params);
  const account = scoped.accounts.find(({ id }) => id === params["account"])?.name;
  return {
    ok: true,
    data: await scoped.search(request),
    use: describeSearch(request, { account }),
  };
};
