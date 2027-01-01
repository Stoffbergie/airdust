import type { MailThreadDetail, MailThreadMessage, MailedPerson } from "@airdust/contracts";

import type { StoreDb } from "../store/StoreDb.ts";
import type { ReadRequest, ScopedItem } from "./agents/scoped/ScopedItem.ts";
import type { StoredMailIdentity } from "./mail/store/mailIdentity.ts";
import type { MailAuthor } from "./mail/store/ownMail.ts";
import type { MailEnvelopeRecord } from "./mailReading.ts";

/** A stored message and the file it was last read from. */
export interface StoredMailFile extends StoredMailIdentity {
  readonly body_ref: string | null;
}

/** Describes a message of Apple Mail's index as if it were stored. */
export function toStoredMailFile(env: MailEnvelopeRecord): StoredMailFile {
  return {
    external_id: String(env.rowId),
    account_id: env.accountId,
    global_key: env.rfcMessageId,
    sender_email: env.senderEmail,
    created_at: env.dateReceivedMs,
    body_ref: null,
  };
}

/** Which conversation to show, within its account. */
export interface MailThreadKey {
  readonly threadId: string;
  readonly accountId: string;
  /** A message of it in Apple Mail, for a conversation Airdust may have stored nothing of. */
  readonly known?: StoredMailFile | undefined;
}

/** What every message of a thread is shown with. */
export interface MailDetailContext {
  readonly db: StoreDb["db"];
  readonly nowMs: number;
}

/** A message of a thread, with whose mail it is. */
export type AuthoredMailMessage = MailThreadMessage & { readonly author: MailAuthor };

/** A message of a thread before its text is read. */
export interface ThreadEntry {
  readonly id: string;
  readonly accountId: string;
  readonly messageId: string;
  readonly createdAt: number;
  readonly author: MailAuthor;
  readonly senderEmail: string;
  readonly subject: string;
  readonly snippet: string;
  readonly locateFile: () => string | undefined;
  readonly read: (withBody: boolean) => AuthoredMailMessage;
}

/** The messages of a thread, and the one Reply and Forward act on. */
export interface ShownThread {
  readonly messages: Array<AuthoredMailMessage>;
  /** Whether the message with this `Message-ID` is among them, with something to read. */
  readonly hasCopyOf: (messageId: string) => boolean;
  readonly messageToAnswerId: string | undefined;
}

/** A mail Airdust did not store itself, with the conversation it is in. */
export interface FolderMail extends MailThreadKey {
  readonly messageId: string;
  readonly subject: string;
}

/** A mail thread, with whose mail each message is. */
export interface AuthoredMailThread extends MailThreadDetail {
  readonly messages: ReadonlyArray<AuthoredMailMessage>;
}

/** Which mail counts: from one of these people, in one of these accounts, come in after a moment. */
export interface LaterMail {
  readonly accountIds: ReadonlyArray<string>;
  readonly addresses: ReadonlyArray<string>;
  readonly afterMs: number;
}

/** Every copy that Apple Mail has of some mails, by their Message-ID without its brackets. */
export type MailCopies = ReadonlyMap<string, ReadonlyArray<MailEnvelopeRecord>>;

/** Reads conversations: the messages that are stored, and the rest that Apple Mail keeps. */
export interface MailThreads {
  /**
   * Finds a mail that only Apple Mail has, in these accounts. Its conversation leaves out trash and
   * junk, so look for the mail in there before anything of it is given away.
   */
  readonly findFolderMail: (
    db: StoreDb["db"],
    accountIds: ReadonlyArray<string>,
    id: string,
  ) => FolderMail | undefined;
  /** Reads what the window shows of the conversation behind an inbox row. */
  readonly readDetail: (
    db: StoreDb["db"],
    inboxId: string,
    nowMs?: number,
  ) => AuthoredMailThread | undefined;
  /** Reads messages that the window left out of the conversation behind an inbox row. */
  readonly readDetailMessages: (
    db: StoreDb["db"],
    inboxId: string,
    messageIds: ReadonlySet<string>,
    nowMs: number,
  ) => Array<AuthoredMailMessage>;
  /** Reads a conversation with the text of its newest message and of the one to answer. */
  readonly readShown: (context: MailDetailContext, thread: MailThreadKey) => ShownThread;
  /** Reads some messages of a conversation with their text. */
  readonly readMessages: (
    context: MailDetailContext,
    thread: MailThreadKey,
    messageIds: ReadonlySet<string>,
  ) => Array<AuthoredMailMessage>;
  /** Lists the messages of a conversation, oldest first, without opening their files. */
  readonly listEntries: (context: MailDetailContext, thread: MailThreadKey) => Array<ThreadEntry>;
  /** Reads a page of a conversation the way an assistant is given it. */
  readonly readForAgent: (
    db: StoreDb["db"],
    thread: MailThreadKey & { readonly storedId: string; readonly subject: string },
    request: ReadRequest,
  ) => ScopedItem | undefined;
  /**
   * Whether there is a later mail with this subject, in whichever conversation. False as well when
   * Apple Mail cannot tell.
   */
  readonly hasLaterMail: (subject: string, query: LaterMail) => boolean;
  /** Whether the text of a mail has a link to stop getting it. */
  readonly hasUnsubscribeLink: (html: string) => boolean;
  /** Looks up at once what Apple Mail has in every account of some conversations. */
  readonly readCopies: (
    db: StoreDb["db"],
    threads: ReadonlyArray<Pick<MailThreadKey, "accountId" | "threadId">>,
  ) => MailCopies;
  /**
   * Reads the conversation of some stored messages in every account, as a mail can reach more than
   * one. There is nothing when Apple Mail has none of them or cannot be read.
   */
  readonly readInAllAccounts: (
    known: ReadonlyArray<StoredMailFile>,
    copies?: MailCopies,
  ) => ReadonlyArray<MailEnvelopeRecord>;
  /** Whether a conversation id was given out before Apple Mail last rebuilt its index. */
  readonly isOfEarlierIndex: (store: Pick<StoreDb, "db">, threadId: string) => boolean;
  /** Keeps what Apple Mail knows open while this runs, for reading many conversations. */
  readonly shareReads: <T>(read: () => T) => T;
  /** Lists who the person wrote a mail to lately, with when they last did. */
  readonly listPeopleWrittenTo: (db: StoreDb["db"]) => ReadonlyArray<MailedPerson>;
}
