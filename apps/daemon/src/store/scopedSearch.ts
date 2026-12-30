import type { DatabaseSync } from "node:sqlite";

import type { GlobalSearchResponse, SearchHitView, SourceKind } from "@airdust/contracts";
import { isChatSource } from "@airdust/shared/chatSources";

import type { GrantableAccount } from "./AgentConnectionQueries.ts";
import { DAY_MS } from "./queryRows.ts";
import { listChatCopies, readRepeatedChats } from "./repeatedChats.ts";
import { queryIncludedChatIds } from "./scopedChats.ts";
import { excerptMatches } from "./scopedExcerpt.ts";
import { formatLocalIso } from "./ScopedItem.ts";
import { type Page, takePage } from "./scopedPages.ts";
import { describeReminderState } from "./scopedReminders.ts";
import {
  countKinds,
  type FoundCounts,
  groupByChat,
  type HitGroup,
  isForWords,
  leaveOutTwinEvents,
  listEach,
} from "./scopedSearchGroups.ts";
import {
  dropQuestionWords,
  findTopic,
  isQuestion,
  listShorterSearches,
} from "./scopedSearchWords.ts";
import { NAMES_SHOWN } from "./SearchEntityQueries.ts";
import type { SearchLane } from "./SearchLane.ts";
import type { SearchLimits } from "./searchNarrowing.ts";
import { foldText } from "./searchText.ts";
import type { TimeRange } from "./searchTimeWords.ts";
import type { StoreDb } from "./StoreDb.ts";

/** What a connection can limit a search to one kind of. */
export const SEARCH_KINDS = ["mail", "chat", "event", "note", "reminder", "file"] as const;

const KIND_OF_HIT = {
  mail: "mail",
  chat: "channel",
  event: "calendar",
  note: "note",
  reminder: "reminder",
  file: "attachment",
} as const;

/** What a connection searches for, and in what. */
export interface SearchRequest extends Omit<SearchLimits, "kind"> {
  readonly query: string;
  readonly kind?: (typeof SEARCH_KINDS)[number] | undefined;
  readonly accountIds?: ReadonlyArray<string> | undefined;
  readonly page: Page;
}

/** Search results with ids that `read` accepts. */
export interface ScopedSearchResult {
  readonly query: string;
  /** How many there are on all pages, when there are several. */
  readonly counts?: FoundCounts | undefined;
  readonly results: ReadonlyArray<Record<string, unknown>>;
  readonly channels: ReadonlyArray<Record<string, unknown>>;
  readonly attachments: ReadonlyArray<Record<string, unknown>>;
  readonly nextOffset: number | undefined;
  readonly moreNotShown: string | undefined;
  /** Says which word is not in the results, when nothing has all of them. */
  readonly notAllWords?: string | undefined;
}

/** More than any search gives, as that many are counted. */
const MAX_FOUND = 100_000;
const MORE_NOT_SHOWN =
  "More may match than the pages of this search give. Narrow it by date, person or account to see the rest";
const MORE_NAMES_NOT_SHOWN =
  "More files or channels have a name like this. Give more words of the name to see the right one";

function describeSearchHit(
  hit: SearchHitView,
  snippet: string | undefined,
): Record<string, unknown> {
  return {
    id: hit.id,
    kind: hit.kind,
    accountId: hit.accountId,
    title: hit.title,
    from: hit.subtitle,
    fromEmail: hit.senderEmail,
    snippet,
    time: hit.time,
    at: hit.atMs === undefined ? undefined : formatLocalIso(hit.atMs),
  };
}

/** Describes results with the part of their text that was searched for. */
async function describeHits(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  found: {
    readonly groups: ReadonlyArray<HitGroup>;
    readonly query: string;
    readonly isCut: boolean;
  },
): Promise<ScopedSearchResult["results"]> {
  const { groups, query, isCut } = found;
  const excerpts = await excerptMatches(db, accountIds, {
    hits: groups.map(({ hit }) => hit),
    query,
  });
  return groups.map(({ hit, count }) => ({
    ...describeSearchHit(hit, excerpts.get(hit)),
    ...(count > 1 ? { foundTimes: `${String(count)}${isCut ? " or more" : ""}` } : {}),
    ...(hit.kind === "reminder" ? describeReminderState(db, hit.id) : {}),
  }));
}

/** Mail of several accounts comes one after the other, so the newest are picked from this many. */
const MAX_MAIL_COMPARED = 200;
const WEEK_MS = 7 * DAY_MS;

interface SearchHost {
  readonly store: StoreDb;
  readonly searchLane: Pick<SearchLane, "searchForConnection">;
}

function isVisible(
  item: { readonly kind: string; readonly channelId?: string | undefined },
  includedChats: ReadonlySet<string>,
): boolean {
  return item.kind !== "channel" || includedChats.has(item.channelId ?? "");
}

/** Whether an account can have a kind of thing. Any can have events, as Teams has meetings. */
export function canHaveKind(source: SourceKind | undefined, kind: SearchRequest["kind"]): boolean {
  if (kind === undefined || kind === "event") return true;
  if (kind === "chat") return isChatSource(source);
  if (kind === "file") return source === "mail" || isChatSource(source);
  if (kind === "note") return source === "notes";
  return source === (kind === "reminder" ? "reminders" : "mail");
}

function describeMore(hasMoreResults: boolean, hasMoreNames: boolean): string | undefined {
  const notes = [
    ...(hasMoreResults ? [MORE_NOT_SHOWN] : []),
    ...(hasMoreNames ? [MORE_NAMES_NOT_SHOWN] : []),
  ];
  return notes.length === 0 ? undefined : notes.join(". ");
}

function describeChannel({ id, name, workspaceName }: GlobalSearchResponse["channels"][number]) {
  return { id, name, workspace: workspaceName };
}

function describeFile(file: GlobalSearchResponse["attachments"][number]) {
  const { name, itemId, channelId, author, atMs, sizeLabel } = file;
  const at = formatLocalIso(atMs);
  return { name, id: itemId, foundIn: channelId ?? itemId, from: author, at, size: sizeLabel };
}

type FindByWords = (query: string) => Promise<GlobalSearchResponse>;

function hasFound({ bestMatch, channels, attachments }: GlobalSearchResponse): boolean {
  return bestMatch !== undefined || channels.length + attachments.length > 0;
}

/** Puts what has this title before the rest of what was found, or gives nothing without one. */
function putTitleFirst(
  found: GlobalSearchResponse,
  title: string,
): GlobalSearchResponse | undefined {
  const wanted = foldText(title);
  const hits = found.bestMatch === undefined ? [] : [found.bestMatch, ...found.related];
  const titled = hits.find((hit) => foldText(hit.title).includes(wanted));
  if (titled === undefined) return undefined;
  return { ...found, bestMatch: titled, related: hits.filter((hit) => hit !== titled) };
}

/**
 * Searches for all words, then for those that are more than a question, then for one less. Of a
 * question that is no title only what it is about counts, as any long text has its other words.
 */
async function findWithMostWords(
  query: string,
  find: FindByWords,
): Promise<{ readonly found: GlobalSearchResponse; readonly leftOut?: string | undefined }> {
  const topic = isQuestion(query) ? findTopic(query) : "";
  const words = topic === "" ? dropQuestionWords(query) : topic;
  if (topic !== "") {
    const titled = putTitleFirst(await find(`"${query.replaceAll('"', "")}"`), query);
    if (titled !== undefined) return { found: titled };
  }
  const first = topic === "" ? query : topic;
  const firstFound = await find(first);
  if (hasFound(firstFound)) return { found: firstFound };
  const found = words === first ? firstFound : await find(words);
  if (hasFound(found)) return { found };
  const shorter = await Promise.all(
    listShorterSearches(words).map(async ({ query: fewer, leftOut }) => ({
      found: await find(fewer),
      leftOut,
    })),
  );
  const [best] = shorter
    .filter((one) => hasFound(one.found))
    .toSorted((a, b) => (b.found.bestMatch?.score ?? 0) - (a.found.bestMatch?.score ?? 0));
  return best ?? { found };
}

/** Picks what to give of the names of channels and files, which only the first page has. */
function pickNames(found: GlobalSearchResponse, { kind, page }: SearchRequest) {
  const names = page.offset === 0 ? found : { channels: [], attachments: [] };
  const filesShown = kind === "file" ? NAMES_SHOWN.onlyFiles : NAMES_SHOWN.files;
  const channels = names.channels.slice(0, NAMES_SHOWN.channels);
  const attachments = names.attachments.slice(0, filesShown);
  const hasMoreNames =
    names.channels.length > channels.length || names.attachments.length > attachments.length;
  return { channels, attachments, hasMoreNames };
}

/** Searches the allowed accounts, and gives one page of what they have. */
export async function searchAccounts(
  { store, searchLane }: SearchHost,
  accounts: ReadonlyArray<GrantableAccount>,
  { query, kind, accountIds: onlyIn, page, ...limits }: SearchRequest,
): Promise<ScopedSearchResult> {
  const searched = accounts
    .filter(({ id }) => onlyIn?.includes(id) ?? true)
    .filter(({ source }) => canHaveKind(source, kind));
  const accountIds = searched.map(({ id }) => id);
  const allowedAccounts = searched.flatMap(({ id, source }) => {
    const seq = store.getAccountSeq(id);
    return seq === undefined ? [] : [{ id, seq, source }];
  });
  const chatIds = limits.chatIds?.flatMap((id) => listChatCopies(store.db, id));
  const { found, leftOut } = await findWithMostWords(query, async (words) =>
    searchLane.searchForConnection({
      query: words,
      allowedAccounts,
      limit: MAX_FOUND,
      limits: { ...limits, kind: kind && KIND_OF_HIT[kind], chatIds },
      isConnectionSearch: true,
    }),
  );
  const hits = found.bestMatch === undefined ? [] : [found.bestMatch, ...found.related];
  const { channels, attachments, hasMoreNames } = pickNames(found, { query, kind, page });
  const foundChatIds = [
    ...channels.map((channel) => channel.id),
    ...[...hits, ...attachments].flatMap(({ channelId }) => channelId ?? []),
  ];
  const includedChats = queryIncludedChatIds(store.db, accountIds, foundChatIds);
  const visible = leaveOutTwinEvents(hits.filter((hit) => isVisible(hit, includedChats)));
  const groups = isForWords(query, limits)
    ? groupByChat(visible, readRepeatedChats(store.db))
    : listEach(visible);
  const { items, nextOffset } = takePage(groups, page);
  const isCut = found.mayHaveMore === true;
  return {
    query,
    counts: nextOffset === undefined ? undefined : { kinds: countKinds(visible), isCut },
    notAllWords:
      leftOut === undefined ? undefined : `Nothing has all these words. "${leftOut}" is left out`,
    results: await describeHits(store.db, accountIds, {
      groups: items,
      query: found.query,
      isCut,
    }),
    channels: channels.filter(({ id }) => includedChats.has(id)).map(describeChannel),
    attachments: attachments
      .filter(
        ({ targetSection, channelId }) =>
          targetSection !== "chats" || includedChats.has(channelId ?? ""),
      )
      .map(describeFile),
    nextOffset,
    moreNotShown: describeMore(isCut, hasMoreNames),
  };
}

/** Finds the newest mail from an address. */
export async function searchNewestMailFrom(
  host: SearchHost,
  accounts: ReadonlyArray<GrantableAccount>,
  from: string,
  limit: number,
): Promise<ScopedSearchResult["results"]> {
  const page = { offset: 0, limit: MAX_MAIL_COMPARED };
  const { results } = await searchAccounts(host, accounts, { query: "", from, kind: "mail", page });
  return results
    .toSorted((a, b) => Date.parse(String(b["at"])) - Date.parse(String(a["at"])))
    .slice(0, limit);
}

/** Between which moments the person wrote, and in which accounts. */
export interface OwnMailRequest {
  readonly range: TimeRange;
  readonly accountIds: ReadonlyArray<string>;
}

/**
 * Finds the mail conversations the person wrote in. One search gives a limited number, so it looks
 * week by week, and a conversation of several weeks is in it more than once.
 */
export async function searchOwnMail(
  host: SearchHost,
  accounts: ReadonlyArray<GrantableAccount>,
  { range, accountIds }: OwnMailRequest,
): Promise<ScopedSearchResult["results"]> {
  const page = { offset: 0, limit: MAX_MAIL_COMPARED };
  const found: Array<Record<string, unknown>> = [];
  for (let { toMs } = range; toMs > range.fromMs; toMs -= WEEK_MS) {
    const week = { fromMs: Math.max(range.fromMs, toMs - WEEK_MS), toMs };
    const request = { query: "", from: "me", kind: "mail", accountIds, range: week, page } as const;
    found.push(...(await searchAccounts(host, accounts, request)).results);
  }
  return found;
}
