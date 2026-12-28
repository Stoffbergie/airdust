import type {
  AgentLevel,
  AgentRights,
  InboxItemView,
  SearchHitView,
  SourceKind,
} from "@airdust/contracts";
import { levelInAccount, levelOf, withoutLooseRights } from "@airdust/shared/agentRights";
import { isChatSource } from "@airdust/shared/chatSources";

import type { SignedMail } from "../outbox/mailSignature.ts";
import { type AgentUse, recordAgentUse } from "./AgentActivity.ts";
import { type GrantableAccount, queryGrantableAccounts } from "./AgentConnectionQueries.ts";
import { createAgentReplyDraft } from "./AgentReplyDraft.ts";
import type { DraftReplyOutcome } from "./agentReplyRequest.ts";
import { sendAgentReply, type SendReplyOutcome } from "./AgentReplySend.ts";
import { queryInboxItems } from "./InboxQueries.ts";
import { listScopedEvents, type ScopedEventList } from "./ScopedEvents.ts";
import { formatLocalIso, type ScopedItem } from "./ScopedItem.ts";
import { listScopedChats, queryIncludedChatIds, readScopedItem } from "./ScopedReads.ts";
import type { SearchLane } from "./SearchLane.ts";
import type { SearchLimits } from "./searchNarrowing.ts";
import type { StoreDb } from "./StoreDb.ts";

/** Fail-closed, account-scoped database facade exposed to `localAccess` handlers. */
export interface ScopedDb {
  readonly connectionId: string;
  readonly accounts: ReadonlyArray<GrantableAccount>;
  readonly level: AgentLevel;
  /** What it may do in one of its accounts. */
  levelIn(accountId: string): AgentLevel;
  recordUse(use?: AgentUse): void;
  listInbox(limit: number): ReadonlyArray<Record<string, unknown>>;
  search(search: SearchRequest): Promise<ScopedSearchResult>;
  read(id: string): ScopedItem | undefined;
  listChats(): ReadonlyArray<Record<string, unknown>>;
  listEvents(range: { readonly fromMs: number; readonly toMs: number }): ScopedEventList;
  /** Leaves a reply waiting for the person, in an account the connection may write drafts in. */
  draftReply(itemId: string, text: string): DraftReplyOutcome;
  /** Sends a reply without asking, in an account the connection may send from. */
  sendReply(itemId: string, text: string): SendReplyOutcome;
}

/** What a connection can limit a search to one kind of. */
export const SEARCH_KINDS = ["mail", "chat", "event", "note", "reminder"] as const;

/** What a connection searches for, and in what. */
export interface SearchRequest extends SearchLimits {
  readonly query: string;
  readonly kind?: (typeof SEARCH_KINDS)[number] | undefined;
  readonly accountId?: string | undefined;
  readonly limit: number;
}

/** Search results with ids that `read` accepts. */
export interface ScopedSearchResult {
  readonly query: string;
  readonly results: ReadonlyArray<Record<string, unknown>>;
  readonly channels: ReadonlyArray<Record<string, unknown>>;
  readonly attachments: ReadonlyArray<Record<string, unknown>>;
}

function describeInboxItem(item: InboxItemView): Record<string, unknown> {
  const isInvite = item.kind === "calendar";
  return {
    id: item.id,
    kind: item.kind,
    accountId: item.accountId,
    from: isInvite ? item.title : item.sender,
    fromEmail: item.senderEmail,
    title: isInvite ? item.sender : item.title,
    snippet: item.snippet,
    at: formatLocalIso(item.arrivedAt),
    unread: item.unread,
    flagged: item.flagged,
  };
}

function describeSearchHit(hit: SearchHitView): Record<string, unknown> {
  return {
    id: hit.id,
    kind: hit.kind,
    accountId: hit.accountId,
    title: hit.title,
    from: hit.subtitle,
    fromEmail: hit.senderEmail,
    snippet: hit.snippet,
    time: hit.time,
    at: hit.atMs === undefined ? undefined : formatLocalIso(hit.atMs),
  };
}

interface ScopedDbHost {
  readonly store: StoreDb;
  readonly searchLane: Pick<SearchLane, "searchForConnection">;
}

function isVisible(
  item: { readonly kind: string; readonly channelId?: string | undefined },
  includedChats: ReadonlySet<string>,
): boolean {
  return item.kind !== "channel" || includedChats.has(item.channelId ?? "");
}

function kindOfSource(source: SourceKind | undefined): SearchRequest["kind"] {
  if (isChatSource(source)) return "chat";
  if (source === "calendar") return "event";
  if (source === "notes") return "note";
  return source === "reminders" ? "reminder" : "mail";
}

async function searchAccounts(
  { store, searchLane }: ScopedDbHost,
  accounts: ReadonlyArray<GrantableAccount>,
  { query, kind, accountId, limit, ...limits }: SearchRequest,
): Promise<ScopedSearchResult> {
  const accountIds = accounts
    .filter(({ id }) => accountId === undefined || id === accountId)
    .filter(({ source }) => kind === undefined || kind === kindOfSource(source))
    .map(({ id }) => id);
  const allowedAccounts = accountIds.flatMap((id) => {
    const seq = store.getAccountSeq(id);
    return seq === undefined ? [] : [{ id, seq }];
  });
  const found = await searchLane.searchForConnection({
    query,
    allowedAccounts,
    limit,
    limits,
    isConnectionSearch: true,
  });
  const hits = found.bestMatch === undefined ? [] : [found.bestMatch, ...found.related];
  const foundChatIds = [
    ...found.channels.map((channel) => channel.id),
    ...[...hits, ...found.attachments].flatMap(({ channelId }) => channelId ?? []),
  ];
  const includedChats = queryIncludedChatIds(store.db, accountIds, foundChatIds);
  return {
    query,
    results: hits.filter((hit) => isVisible(hit, includedChats)).map(describeSearchHit),
    channels: found.channels
      .filter((channel) => includedChats.has(channel.id))
      .map((channel) => ({
        id: channel.id,
        name: channel.name,
        workspace: channel.workspaceName,
      })),
    attachments: found.attachments
      .filter(
        (attachment) =>
          attachment.targetSection !== "chats" || includedChats.has(attachment.channelId ?? ""),
      )
      .map((attachment) => ({
        name: attachment.name,
        foundIn: attachment.channelId ?? attachment.itemId,
      })),
  };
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
    recordUse: (use) => recordAgentUse(store, grant.connectionId, use),
    listInbox: (limit) =>
      queryInboxItems(store.db, { accountIds, skipHiddenChats: true, limit }).map(
        describeInboxItem,
      ),
    search: async (search) => searchAccounts(host, accounts, search),
    read: (id) => readScopedItem(store.db, accountIds, id),
    listChats: () => listScopedChats(store.db, accountIds),
    listEvents: (range) => listScopedEvents(store.db, accountIds, range),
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
