import type { AgentLevel, AgentRights } from "@airdust/contracts";

import type { StoreDb } from "../../../store/StoreDb.ts";
import {
  type AccountReadState,
  describeReadState,
  type LastRead,
} from "../../accounts/store/accountReadState.ts";
import type { SignedMail } from "../../outbox/mail/mailSignature.ts";
import type { SearchLane } from "../../search/SearchLane.ts";
import type { HeldSendsByChat } from "../HeldSends.ts";
import { type AgentUse, recordAgentUse } from "../store/AgentActivity.ts";
import {
  type GrantableAccount,
  limitRights,
  queryGrantableAccounts,
} from "../store/AgentConnectionQueries.ts";
import type { ToneSeenByChat } from "../ToneSeen.ts";
import {
  type AttachmentRequest,
  findScopedAttachment,
  type ReadFile,
  type ScopedAttachment,
} from "./scopedAttachments.ts";
import { openScopedCalendar, type ScopedCalendar } from "./scopedCalendar.ts";
import { type CatchUp, catchUpScoped, describeInboxItem } from "./scopedCatchUp.ts";
import { type ChatPage, listScopedChats, listScopedInbox } from "./scopedChats.ts";
import { type FindFiles, openScopedMessages, type ScopedMessages } from "./scopedMessages.ts";
import type { Page, PageOf } from "./scopedPages.ts";
import { openScopedPeople, type ScopedPeople } from "./scopedPeople.ts";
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
import { openScopedWriting, type ScopedWriting } from "./scopedWriting.ts";
import { resolveId, shortenId } from "./shortIds.ts";

/** Fail-closed, account-scoped database facade exposed to `localAccess` handlers. */
export interface ScopedDb extends ScopedPeople {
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
  search(search: SearchRequest): Promise<ScopedSearchResult>;
  read(request: Parameters<typeof readScopedItem>[2]): ReturnType<typeof readScopedItem>;
  readAttachment(request: AttachmentRequest): Promise<ScopedAttachment | undefined>;
  /** Lists the chats of all its accounts, or of some. */
  listChats(page: ChatPage, onlyIn?: ReadonlyArray<string>): PageOf<Record<string, unknown>>;
  /** Finds or opens the WhatsApp chat with a phone number, and gives its id. */
  openChatWithNumber(accountId: string, digits: string): Promise<string>;
  readonly calendar: ScopedCalendar;
  /** How the person writes to somebody. */
  readonly writing: ScopedWriting;
  /** What it writes, and what became of it. */
  readonly messages: ScopedMessages;
  /** What did not go out yet. Nothing when it is not known which chat of an assistant asks. */
  readonly heldSends: HeldSendsByChat | undefined;
}

interface ScopedDbHost {
  readonly store: StoreDb;
  readonly searchLane: Pick<SearchLane, "searchForConnection">;
  lastRead(account: GrantableAccount): LastRead | undefined;
  /** Reads a file of a message that may be read, from what is on this Mac. */
  readonly readFile: ReadFile;
  openChatWithNumber(accountId: string, digits: string): Promise<string>;
}

/** What one connection may do, and what it brings along. */
interface ScopedGrant {
  readonly connectionId: string;
  /** Which of the chats that share the connection asks, when it says so. */
  readonly session: string | undefined;
  readonly rights: AgentRights;
  readonly sign: (accountId: string) => SignedMail;
  readonly findFiles: FindFiles;
  readonly toneSeen: ToneSeenByChat;
  readonly heldSends: HeldSendsByChat | undefined;
  readonly readSignature: (accountId: string) => string | undefined;
}

/** Creates a fail-closed `ScopedDb` bound to currently enabled accounts inside an authorized grant. */
export function createScopedDb(host: ScopedDbHost, grant: ScopedGrant): ScopedDb {
  const { store } = host;
  const accounts = queryGrantableAccounts(store.db).filter(({ id }) =>
    grant.rights.read.includes(id),
  );
  const accountIds = accounts.map((account) => account.id);
  const { rights, level, levelIn } = limitRights(grant.rights, accounts);
  return {
    connectionId: grant.connectionId,
    accounts,
    level,
    canSend: store.allowSend,
    levelIn,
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
    ...openScopedPeople(store.db, accountIds),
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
    writing: openScopedWriting(store, accountIds, grant.toneSeen),
    heldSends: grant.heldSends,
    messages: openScopedMessages(store, { ...grant, rights, accountIds }),
  };
}
