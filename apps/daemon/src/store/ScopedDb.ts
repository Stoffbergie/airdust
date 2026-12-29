import type { AgentLevel, AgentRights } from "@airdust/contracts";
import { levelInAccount, levelOf, withoutLooseRights } from "@airdust/shared/agentRights";

import type { SignedMail } from "../outbox/mailSignature.ts";
import { type AccountReadState, describeReadState } from "./accountReadState.ts";
import { type AgentUse, recordAgentUse } from "./AgentActivity.ts";
import { type GrantableAccount, queryGrantableAccounts } from "./AgentConnectionQueries.ts";
import {
  createAgentMessageDraft,
  type DraftMessageOutcome,
  type MessageRequest,
} from "./AgentMessageDraft.ts";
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
import { listScopedChats, listScopedInbox } from "./scopedChats.ts";
import { listScopedEvents, type ScopedEventList } from "./ScopedEvents.ts";
import { formatLocalIso, type ReadRequest, type ScopedItem } from "./ScopedItem.ts";
import { type Page, type PageOf, takePage } from "./scopedPages.ts";
import { type PersonOutcome, type PersonRequest, readScopedPerson } from "./scopedPerson.ts";
import { readScopedItem } from "./ScopedReads.ts";
import {
  searchAccounts,
  searchNewestMailFrom,
  type ScopedSearchResult,
  type SearchRequest,
} from "./scopedSearch.ts";
import type { SearchLane } from "./SearchLane.ts";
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
  readState(account: GrantableAccount): AccountReadState;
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
  /** Leaves a message of its own waiting for the person, at every level that may write drafts. */
  draftMessage(
    message: Omit<MessageRequest, "connectionId" | "accountIds" | "allowedIds">,
  ): DraftMessageOutcome;
  /** Sends a reply without asking, in an account the connection may send from. */
  sendReply(itemId: string, text: string): SendReplyOutcome;
}

interface ScopedDbHost {
  readonly store: StoreDb;
  readonly searchLane: Pick<SearchLane, "searchForConnection">;
  lastReadAtMs(account: GrantableAccount): number | undefined;
  /** Reads a file of a message that may be read, from what is on this Mac. */
  readonly readFile: ReadFile;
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
    readState: (account) => describeReadState(store.db, account.id, host.lastReadAtMs(account)),
    recordUse: (use) => recordAgentUse(store, grant.connectionId, use),
    catchUp: (request) => catchUpScoped(store, accountIds, request),
    readPerson: (request) =>
      readScopedPerson(store, accountIds, {
        ...request,
        searchMailFrom: async (from) => searchNewestMailFrom(host, accounts, from, request.limit),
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
    listChats: (page) => takePage(listScopedChats(store.db, accountIds, rights.draft), page),
    listEvents: (range, page) => listScopedEvents(store.db, accountIds, { range, page }),
    draftReply: (itemId, text) =>
      createAgentReplyDraft(store, {
        connectionId: grant.connectionId,
        accountIds,
        allowedIds: rights.draft,
        itemId,
        text,
      }),
    draftMessage: (message) =>
      createAgentMessageDraft(store, {
        ...message,
        connectionId: grant.connectionId,
        accountIds,
        allowedIds: rights.draft,
      }),
    sendReply: (itemId, text) => sendAgentReply(store, { ...grant, accountIds, itemId, text }),
  };
}
