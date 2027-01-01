import type { AgentLevel, AgentRights } from "@airdust/contracts";
import { levelInAccount, levelOf, withoutLooseRights } from "@airdust/shared/agentRights";

import type { SignedMail } from "../outbox/mailSignature.ts";
import { type AccountReadState, describeReadState, type LastRead } from "./accountReadState.ts";
import { type AgentUse, recordAgentUse } from "./AgentActivity.ts";
import { type GrantableAccount, queryGrantableAccounts } from "./AgentConnectionQueries.ts";
import { type FindFiles, openScopedMessages, type ScopedMessages } from "./ownMessages.ts";
import {
  type AttachmentRequest,
  findScopedAttachment,
  type ReadFile,
  type ScopedAttachment,
} from "./scopedAttachments.ts";
import { openScopedCalendar, type ScopedCalendar } from "./scopedCalendar.ts";
import { type CatchUp, catchUpScoped, describeInboxItem } from "./scopedCatchUp.ts";
import { type ChatPage, listScopedChats, listScopedInbox } from "./scopedChats.ts";
import type { Page, PageOf } from "./scopedPages.ts";
import { findSearchedPeople, type PeopleRequest } from "./scopedPeople.ts";
import { type PersonOutcome, type PersonRequest, readScopedPerson } from "./scopedPerson.ts";
import { readScopedItem } from "./ScopedReads.ts";
import {
  searchAccounts,
  searchNewestMailFrom,
  searchOwnMail,
  type ScopedSearchResult,
  type SearchRequest,
} from "./scopedSearch.ts";
import { listByState, type ListedState } from "./scopedStates.ts";
import type { SearchedPeople } from "./searchConditions.ts";
import type { SearchLane } from "./SearchLane.ts";
import { resolveId, shortenId } from "./shortIds.ts";
import type { StoreDb } from "./StoreDb.ts";

/** Fail-closed, account-scoped database facade exposed to `localAccess` handlers. */
export interface ScopedDb {
  readonly connectionId: string;
  readonly accounts: ReadonlyArray<GrantableAccount>;
  readonly level: AgentLevel;
  /** Whether the person has sending turned on. */
  readonly canSend: boolean;
  /** What it may do in one of its accounts. */
  levelIn(accountId: string): AgentLevel;
  /** When an account was last read, or nothing when it was not since Airdust started. */
  readState(account: GrantableAccount): AccountReadState;
  recordUse(use?: AgentUse): void;
  /** Gives something a short id that lasts. It opens nothing by itself. */
  shortenId(kind: string, id: string): string;
  /** Gives what a short id stands for. Whether it may be read is asked when it is. */
  resolveId(id: string): string;
  catchUp(request: Parameters<typeof catchUpScoped>[2]): Promise<CatchUp>;
  readPerson(request: PersonRequest): Promise<PersonOutcome>;
  listInbox(page: Page): PageOf<Record<string, unknown>>;
  /** Lists what is unread, flagged, done and so on. */
  listByState(asked: ListedState): Promise<ReadonlyArray<Record<string, unknown>>>;
  /** Finds whom a search can be about. */
  findPeople(request: PeopleRequest): SearchedPeople;
  search(search: SearchRequest): Promise<ScopedSearchResult>;
  read(request: Parameters<typeof readScopedItem>[2]): ReturnType<typeof readScopedItem>;
  readAttachment(request: AttachmentRequest): Promise<ScopedAttachment | undefined>;
  /** Lists the chats of all its accounts, or of some. */
  listChats(page: ChatPage, onlyIn?: ReadonlyArray<string>): PageOf<Record<string, unknown>>;
  /** Finds or opens the WhatsApp chat with a phone number, and gives its id. */
  openChatWithNumber(accountId: string, digits: string): Promise<string>;
  readonly calendar: ScopedCalendar;
  /** What it writes, and what became of it. */
  readonly messages: ScopedMessages;
}

interface ScopedDbHost {
  readonly store: StoreDb;
  readonly searchLane: Pick<SearchLane, "searchForConnection">;
  lastRead(account: GrantableAccount): LastRead | undefined;
  /** Reads a file of a message that may be read, from what is on this Mac. */
  readonly readFile: ReadFile;
  openChatWithNumber(accountId: string, digits: string): Promise<string>;
}

/**
 * Keeps the rights that count in these accounts. In a calendar that became read only that is only
 * reading, whatever was given before.
 */
function limitRights(rights: AgentRights, accounts: ReadonlyArray<GrantableAccount>): AgentRights {
  const writableIds = accounts.filter(({ readOnly }) => !readOnly).map(({ id }) => id);
  return withoutLooseRights({
    ...rights,
    read: accounts.map(({ id }) => id),
    draft: writableIds.filter((id) => rights.draft.includes(id)),
  });
}

/** Creates a fail-closed `ScopedDb` bound to currently enabled accounts inside an authorized grant. */
export function createScopedDb(
  host: ScopedDbHost,
  grant: {
    readonly connectionId: string;
    readonly rights: AgentRights;
    readonly sign: (accountId: string) => SignedMail;
    readonly findFiles: FindFiles;
    readonly readSignature: (accountId: string) => string | undefined;
  },
): ScopedDb {
  const { store } = host;
  const accounts = queryGrantableAccounts(store.db).filter(({ id }) =>
    grant.rights.read.includes(id),
  );
  const accountIds = accounts.map((account) => account.id);
  const rights = limitRights(grant.rights, accounts);
  return {
    connectionId: grant.connectionId,
    accounts,
    level: levelOf(rights),
    canSend: store.allowSend,
    levelIn: (accountId) => levelInAccount(rights, accountId),
    readState: (account) => describeReadState(store.db, account.id, host.lastRead(account)),
    recordUse: (use) => recordAgentUse(store, grant.connectionId, use),
    shortenId: (kind, id) => shortenId(store, kind, id),
    resolveId: (id) => resolveId(store, id),
    listByState: async (asked) =>
      listByState(store, accountIds, {
        ...asked,
        searchOwnMail: async (request) => searchOwnMail(host, accounts, request),
      }),
    catchUp: (request) => catchUpScoped(store, accountIds, request),
    findPeople: (request) => findSearchedPeople(store.db, accountIds, request),
    readPerson: (request) =>
      readScopedPerson(store, accountIds, {
        ...request,
        searchMailFrom: async (from) => searchNewestMailFrom(host, accounts, from, request.limit),
      }),
    listInbox: (page) => {
      const { items, nextOffset } = listScopedInbox(store.db, accountIds, page);
      return { items: items.map((item) => describeInboxItem(store.db, item)), nextOffset };
    },
    search: async (search) => searchAccounts(host, accounts, search),
    read: (request) => readScopedItem(store.db, accountIds, request),
    readAttachment: async (request) => {
      const found = findScopedAttachment(store.db, accountIds, request);
      return found && { ...found, file: await host.readFile(found) };
    },
    listChats: (page, onlyIn = accountIds) =>
      listScopedChats(
        store.db,
        accountIds.filter((id) => onlyIn.includes(id)),
        { writableIds: rights.draft, page },
      ),
    openChatWithNumber: (accountId, digits) => host.openChatWithNumber(accountId, digits),
    calendar: openScopedCalendar(store, accountIds),
    messages: openScopedMessages(store, { ...grant, rights, accountIds }),
  };
}
