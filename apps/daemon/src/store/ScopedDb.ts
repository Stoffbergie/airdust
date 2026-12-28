import type { InboxItemView, SearchHitView } from "@airdust/contracts";

import { type AgentUse, recordAgentUse } from "./AgentActivity.ts";
import {
  DRAFTING_GROUP,
  type GrantableAccount,
  queryGrantableAccounts,
} from "./AgentConnectionQueries.ts";
import { createAgentReplyDraft, type DraftReplyOutcome } from "./AgentReplyDraft.ts";
import { queryInboxItems } from "./InboxQueries.ts";
import { listScopedEvents, type ScopedEventList } from "./ScopedEvents.ts";
import { formatLocalIso, type ScopedItem } from "./ScopedItem.ts";
import { listScopedChats, queryIncludedChatIds, readScopedItem } from "./ScopedReads.ts";
import { runScopedSearch } from "./SearchEngine.ts";
import type { StoreDb } from "./StoreDb.ts";

/** Fail-closed, account-scoped database facade exposed to `localAccess` handlers. */
export interface ScopedDb {
  readonly connectionId: string;
  readonly accounts: ReadonlyArray<GrantableAccount>;
  readonly canDraft: boolean;
  readonly groups: ReadonlyArray<string>;
  recordUse(use?: AgentUse): void;
  listInbox(limit: number): ReadonlyArray<Record<string, unknown>>;
  search(query: string, limit: number): ScopedSearchResult;
  read(id: string): ScopedItem | undefined;
  listChats(): ReadonlyArray<Record<string, unknown>>;
  listEvents(range: { readonly fromMs: number; readonly toMs: number }): ScopedEventList;
  /** Leaves a reply waiting for the person. Only callable by a connection that may write drafts. */
  draftReply(mailId: string, text: string): DraftReplyOutcome;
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
  };
}

function isVisible(
  item: { readonly kind: string; readonly channelId?: string | undefined },
  includedChats: ReadonlySet<string>,
): boolean {
  return item.kind !== "channel" || includedChats.has(item.channelId ?? "");
}

function searchAccounts(
  store: StoreDb,
  accountIds: ReadonlyArray<string>,
  query: string,
  limit: number,
): ScopedSearchResult {
  const allowedAccounts = accountIds.flatMap((id) => {
    const seq = store.getAccountSeq(id);
    return seq === undefined ? [] : [{ id, seq }];
  });
  const found = runScopedSearch(store.db, {
    query,
    allowedAccounts,
    limit,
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
  store: StoreDb,
  grant: {
    readonly connectionId: string;
    readonly allowedAccountIds: ReadonlyArray<string>;
    readonly groups: ReadonlyArray<string>;
  },
): ScopedDb {
  const granted = new Set(grant.allowedAccountIds);
  const accounts = queryGrantableAccounts(store.db).filter((account) => granted.has(account.id));
  const accountIds = accounts.map((account) => account.id);
  return {
    connectionId: grant.connectionId,
    accounts,
    canDraft: grant.groups.includes(DRAFTING_GROUP),
    groups: [...grant.groups],
    recordUse: (use) => recordAgentUse(store, grant.connectionId, use),
    listInbox: (limit) =>
      queryInboxItems(store.db, { accountIds, skipHiddenChats: true, limit }).map(
        describeInboxItem,
      ),
    search: (query, limit) => searchAccounts(store, accountIds, query, limit),
    read: (id) => readScopedItem(store.db, accountIds, id),
    listChats: () => listScopedChats(store.db, accountIds),
    listEvents: (range) => listScopedEvents(store.db, accountIds, range),
    draftReply: (mailId, text) => {
      if (!grant.groups.includes(DRAFTING_GROUP)) throw new Error("Drafting is not allowed");
      return createAgentReplyDraft(store, {
        connectionId: grant.connectionId,
        accountIds,
        mailId,
        text,
      });
    },
  };
}
