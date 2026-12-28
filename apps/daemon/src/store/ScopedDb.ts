import type { AgentLevel, AgentRights, SearchHitView, SourceKind } from "@airdust/contracts";
import { levelInAccount, levelOf, withoutLooseRights } from "@airdust/shared/agentRights";
import { isChatSource } from "@airdust/shared/chatSources";

import type { SignedMail } from "../outbox/mailSignature.ts";
import { type AgentUse, recordAgentUse } from "./AgentActivity.ts";
import { type GrantableAccount, queryGrantableAccounts } from "./AgentConnectionQueries.ts";
import { createAgentReplyDraft } from "./AgentReplyDraft.ts";
import type { DraftReplyOutcome } from "./agentReplyRequest.ts";
import { sendAgentReply, type SendReplyOutcome } from "./AgentReplySend.ts";
import {
  type AttachmentRequest,
  findScopedAttachment,
  type ReadFile,
  type ScopedAttachment,
} from "./scopedAttachments.ts";
import { type CatchUp, catchUpScoped, describeInboxItem } from "./scopedCatchUp.ts";
import { listScopedChats, listScopedInbox, queryIncludedChatIds } from "./scopedChats.ts";
import { listScopedEvents, type ScopedEventList } from "./ScopedEvents.ts";
import { formatLocalIso, type ReadRequest, type ScopedItem } from "./ScopedItem.ts";
import { excerpt, type Page, type PageOf, takePage } from "./scopedPages.ts";
import { type PersonOutcome, type PersonRequest, readScopedPerson } from "./scopedPerson.ts";
import { readScopedItem } from "./ScopedReads.ts";
import { NAMES_SHOWN } from "./SearchEntityQueries.ts";
import type { SearchLane } from "./SearchLane.ts";
import type { SearchLimits } from "./searchNarrowing.ts";
import type { TimeRange } from "./searchTimeWords.ts";
import type { StoreDb } from "./StoreDb.ts";

/** Fail-closed, account-scoped database facade exposed to `localAccess` handlers. */
export interface ScopedDb {
  readonly connectionId: string;
  readonly accounts: ReadonlyArray<GrantableAccount>;
  readonly level: AgentLevel;
  /** What it may do in one of its accounts. */
  levelIn(accountId: string): AgentLevel;
  /** When an account was last read, or nothing when it was not since Airdust started. */
  lastReadAt(account: GrantableAccount): string | undefined;
  recordUse(use?: AgentUse): void;
  catchUp(request: Parameters<typeof catchUpScoped>[2]): Promise<CatchUp>;
  readPerson(request: PersonRequest): Promise<PersonOutcome>;
  listInbox(page: Page): PageOf<Record<string, unknown>>;
  search(search: SearchRequest): Promise<ScopedSearchResult>;
  read(request: ReadRequest): ScopedItem | undefined;
  readAttachment(request: AttachmentRequest): Promise<ScopedAttachment | undefined>;
  listChats(page: Page): PageOf<Record<string, unknown>>;
  listEvents(range: TimeRange, page: Page): ScopedEventList;
  /** Leaves a reply waiting for the person, in an account the connection may write drafts in. */
  draftReply(itemId: string, text: string): DraftReplyOutcome;
  /** Sends a reply without asking, in an account the connection may send from. */
  sendReply(itemId: string, text: string): SendReplyOutcome;
}

/** What a connection can limit a search to one kind of. */
export const SEARCH_KINDS = ["mail", "chat", "event", "note", "reminder"] as const;

const KIND_OF_HIT = {
  mail: "mail",
  chat: "channel",
  event: "calendar",
  note: "note",
  reminder: "reminder",
} as const;

/** What a connection searches for, and in what. */
export interface SearchRequest extends Omit<SearchLimits, "kind"> {
  readonly query: string;
  readonly kind?: (typeof SEARCH_KINDS)[number] | undefined;
  readonly accountId?: string | undefined;
  readonly page: Page;
}

/** Search results with ids that `read` accepts. */
export interface ScopedSearchResult {
  readonly query: string;
  readonly results: ReadonlyArray<Record<string, unknown>>;
  readonly channels: ReadonlyArray<Record<string, unknown>>;
  readonly attachments: ReadonlyArray<Record<string, unknown>>;
  readonly nextOffset: number | undefined;
  readonly moreNotShown: string | undefined;
}

const MORE_NOT_SHOWN =
  "More may match than the pages of this search give. Narrow it by date, person or account to see the rest";
const MORE_NAMES_NOT_SHOWN =
  "More files or channels have a name like this. Give more words of the name to see the right one";

function describeSearchHit(hit: SearchHitView): Record<string, unknown> {
  return {
    id: hit.id,
    kind: hit.kind,
    accountId: hit.accountId,
    title: hit.title,
    from: hit.subtitle,
    fromEmail: hit.senderEmail,
    snippet: excerpt(hit.snippet),
    time: hit.time,
    at: hit.atMs === undefined ? undefined : formatLocalIso(hit.atMs),
  };
}

/** Mail of several accounts comes one after the other, so the newest are picked from this many. */
const MAX_MAIL_COMPARED = 200;

interface ScopedDbHost {
  readonly store: StoreDb;
  readonly searchLane: Pick<SearchLane, "searchForConnection">;
  lastReadAtMs(account: GrantableAccount): number | undefined;
  /** Reads a file of a message that may be read, from what is on this Mac. */
  readonly readFile: ReadFile;
}

function isVisible(
  item: { readonly kind: string; readonly channelId?: string | undefined },
  includedChats: ReadonlySet<string>,
): boolean {
  return item.kind !== "channel" || includedChats.has(item.channelId ?? "");
}

/** Whether an account can have a kind of thing. Any can have events, as Teams has meetings. */
function canHave(source: SourceKind | undefined, kind: SearchRequest["kind"]): boolean {
  if (kind === undefined || kind === "event") return true;
  if (kind === "chat") return isChatSource(source);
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

async function searchAccounts(
  { store, searchLane }: ScopedDbHost,
  accounts: ReadonlyArray<GrantableAccount>,
  { query, kind, accountId, page, ...limits }: SearchRequest,
): Promise<ScopedSearchResult> {
  const searched = accounts
    .filter(({ id }) => accountId === undefined || id === accountId)
    .filter(({ source }) => canHave(source, kind));
  const accountIds = searched.map(({ id }) => id);
  const allowedAccounts = searched.flatMap(({ id, source }) => {
    const seq = store.getAccountSeq(id);
    return seq === undefined ? [] : [{ id, seq, source }];
  });
  const found = await searchLane.searchForConnection({
    query,
    allowedAccounts,
    limit: page.offset + page.limit + 1,
    limits: { ...limits, kind: kind && KIND_OF_HIT[kind] },
    isConnectionSearch: true,
  });
  const hits = found.bestMatch === undefined ? [] : [found.bestMatch, ...found.related];
  const { items, nextOffset } = takePage(hits, page);
  const isFirstPage = page.offset === 0;
  const channels = isFirstPage ? found.channels.slice(0, NAMES_SHOWN.channels) : [];
  const attachments = isFirstPage ? found.attachments.slice(0, NAMES_SHOWN.files) : [];
  const hasMoreNames =
    found.channels.length > channels.length || found.attachments.length > attachments.length;
  const foundChatIds = [
    ...channels.map((channel) => channel.id),
    ...[...hits, ...attachments].flatMap(({ channelId }) => channelId ?? []),
  ];
  const includedChats = queryIncludedChatIds(store.db, accountIds, foundChatIds);
  return {
    query,
    results: items.filter((hit) => isVisible(hit, includedChats)).map(describeSearchHit),
    channels: channels
      .filter((channel) => includedChats.has(channel.id))
      .map((channel) => ({
        id: channel.id,
        name: channel.name,
        workspace: channel.workspaceName,
      })),
    attachments: attachments
      .filter(
        (attachment) =>
          attachment.targetSection !== "chats" || includedChats.has(attachment.channelId ?? ""),
      )
      .map((attachment) => ({
        name: attachment.name,
        id: attachment.itemId,
        foundIn: attachment.channelId ?? attachment.itemId,
      })),
    nextOffset,
    moreNotShown: describeMore(found.mayHaveMore === true, isFirstPage && hasMoreNames),
  };
}

/** Finds the newest mail from an address. */
async function searchNewestMailFrom(
  host: ScopedDbHost,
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

/** Creates a fail-closed `ScopedDb` bound to currently enabled accounts inside an authorized grant. */
export function createScopedDb(
  host: ScopedDbHost,
  grant: {
    readonly connectionId: string;
    readonly rights: AgentRights;
    readonly sign: (accountId: string) => SignedMail;
  },
): ScopedDb {
  const { store } = host;
  const accounts = queryGrantableAccounts(store.db).filter(({ id }) =>
    grant.rights.read.includes(id),
  );
  const accountIds = accounts.map((account) => account.id);
  const rights = withoutLooseRights({ ...grant.rights, read: accountIds });
  return {
    connectionId: grant.connectionId,
    accounts,
    level: levelOf(rights),
    levelIn: (accountId) => levelInAccount(rights, accountId),
    lastReadAt: (account) => {
      const atMs = host.lastReadAtMs(account);
      return atMs === undefined ? undefined : formatLocalIso(atMs);
    },
    recordUse: (use) => recordAgentUse(store, grant.connectionId, use),
    catchUp: (request) => catchUpScoped(store, accountIds, request),
    readPerson: (request) =>
      readScopedPerson(store, accountIds, {
        ...request,
        searchMailFrom: async (address) =>
          searchNewestMailFrom(host, accounts, address, request.limit),
      }),
    listInbox: (page) => {
      const { items, nextOffset } = takePage(listScopedInbox(store.db, accountIds), page);
      return { items: items.map(describeInboxItem), nextOffset };
    },
    search: async (search) => searchAccounts(host, accounts, search),
    read: (request) => readScopedItem(store.db, accountIds, request),
    readAttachment: async (request) => {
      const found = findScopedAttachment(store.db, accountIds, request);
      return found && { ...found, file: await host.readFile(found) };
    },
    listChats: (page) => takePage(listScopedChats(store.db, accountIds), page),
    listEvents: (range, page) => listScopedEvents(store.db, accountIds, { range, page }),
    draftReply: (itemId, text) =>
      createAgentReplyDraft(store, {
        connectionId: grant.connectionId,
        accountIds,
        allowedIds: rights.draft,
        itemId,
        text,
      }),
    sendReply: (itemId, text) => sendAgentReply(store, { ...grant, accountIds, itemId, text }),
  };
}
