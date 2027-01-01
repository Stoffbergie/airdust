import type {
  AttachmentView,
  InboxItemView,
  MailFolderKind,
  MailFolderSummary,
  SearchHitView,
} from "@airdust/contracts";

import type { SearchContext } from "../store/SearchEngine.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { MailThreads } from "./mailThreads.ts";

/** One envelope metadata row projected read-only from Apple Mail's `Envelope Index`. */
export interface MailEnvelopeRecord {
  readonly rowId: number;
  readonly rfcMessageId: string;
  /** Apple Mail's number of the conversation, or `0` and the row id for a message in none. */
  readonly conversationId: string;
  readonly accountId: string;
  readonly mailboxUrl: string;
  readonly senderName: string;
  readonly senderEmail: string;
  readonly subject: string;
  readonly summary: string;
  readonly dateReceivedMs: number;
  /** When its sender says it was sent, in the numbers of Apple Mail. Zero when that is unknown. */
  readonly dateSent: number;
  readonly read: boolean;
  readonly flagged: boolean;
  readonly inInbox: boolean;
  readonly inSent: boolean;
}

/** Mail that only Apple Mail has, and which stored mail it takes the place of. */
export interface UnstoredMail {
  readonly hits: ReadonlyArray<SearchHitView>;
  readonly replaces: (stored: SearchHitView) => boolean;
}

/** Finds mail that Airdust has not stored, in Apple Mail itself. */
export interface MailSearch {
  /** Searches the mail that only Apple Mail has. */
  readonly searchUnstored: (
    ctx: SearchContext,
    accountIds: ReadonlyArray<string>,
    isSuperseded: () => boolean,
  ) => UnstoredMail;
  /** Finds the same messages, as Apple Mail has them. */
  readonly findUnstored: (
    ctx: SearchContext,
    accountIds: ReadonlyArray<string>,
    isSuperseded: () => boolean,
  ) => ReadonlyArray<MailEnvelopeRecord>;
}

/** Keeps the words of all mail ready for the next search. Runs beside the searches. */
export interface MailSearchUpkeep {
  /** Keeps the words in this file, for the next start. */
  readonly keepWordsIn: (path: string) => void;
  /** Changes when mail or one of its accounts is switched on or off. Nothing if unknown. */
  readonly describeReadable: (db: StoreDb["db"]) => string | undefined;
  /** Changes when a message or the start of its text is new. Nothing if unknown. */
  readonly describeNewest: (db: StoreDb["db"]) => string | undefined;
  /** Reads the words of new subjects and senders, and says whether that worked. */
  readonly prepare: (db: StoreDb["db"]) => boolean;
  /** Reads the text inside new mail, and says whether that worked. */
  readonly indexTexts: (db: StoreDb["db"]) => Promise<boolean>;
}

/** What a message says, as far as Apple Mail has it. */
export interface MailBody {
  readonly paragraphs: Array<string>;
  readonly bodyHtml: string | undefined;
  /** Who it went to, or nobody when there is no file that says so. */
  readonly toList: Array<string>;
  readonly ccList: Array<string>;
  readonly isPartial: boolean;
  readonly isDeferred?: boolean | undefined;
  readonly parsedAttachments?: ReadonlyArray<AttachmentView> | undefined;
}

/** An attachment as it is saved. */
export interface MailAttachment {
  readonly filename: string;
  /** The whole name it was sent with. `filename` is safe to save with, and may be shorter. */
  readonly sentName: string;
  readonly mimeType: string;
  readonly bytes: Buffer;
}

/** A file in a message, which Apple Mail may not have downloaded yet. */
export interface MailFile {
  readonly filename: string;
  readonly mimeType: string;
  readonly charset?: string | undefined;
  readonly sizeBytes: number;
  readonly isInline: boolean;
  readonly isDownloaded: boolean;
  readonly read: () => Buffer;
}

/**
 * Reads single messages. The shown id of a message says which message it is, so none is found when
 * Apple Mail has given its number to another one.
 */
export interface MailMessages {
  readonly findByShownId: (shownId: string) => MailEnvelopeRecord | undefined;
  readonly findByRowId: (rowId: number) => MailEnvelopeRecord | undefined;
  readonly findByMessageId: (messageId: string) => ReadonlyArray<MailEnvelopeRecord>;
  /** Whether Apple Mail has the message in the trash or as junk. */
  readonly isFiledOutOfSight: (shownId: string) => boolean;
  readonly readBody: (env: MailEnvelopeRecord) => MailBody;
  /** Reads the text in the file of a stored message, when it still is that message. */
  readonly readFileText: (
    path: string,
    messageId: string,
  ) => { readonly textBody: string; readonly htmlBody: string } | undefined;
  /** The attachments of a stored message, without opening its file. */
  readonly listStoredAttachments: (
    db: StoreDb["db"],
    itemId: string,
  ) => ReadonlyArray<AttachmentView>;
  readonly listFiles: (store: StoreDb, shownId: string) => ReadonlyArray<MailFile>;
  readonly readAttachment: (
    store: StoreDb,
    shownId: string,
    partId: string,
  ) => MailAttachment | undefined;
}

/** Reads the folders of Apple Mail. */
export interface MailFolders {
  readonly list: (enabledAccountIds: ReadonlySet<string>) => Array<MailFolderSummary>;
  readonly readItems: (query: {
    readonly role: MailFolderKind;
    readonly accountId?: string | undefined;
    readonly folderId?: string | undefined;
    readonly enabledAccountIds?: ReadonlySet<string> | undefined;
    readonly accountLabels: ReadonlyMap<string, string>;
    readonly limit: number;
  }) => Array<InboxItemView>;
  /** Shows a message in a folder the way the inbox shows a conversation. */
  readonly toItem: (
    env: MailEnvelopeRecord,
    accountLabels: ReadonlyMap<string, string>,
  ) => InboxItemView;
}

/** What the rest of the daemon may read of mail, whether Airdust stored it or not. */
export interface MailReader {
  readonly search: MailSearch;
  readonly upkeep: MailSearchUpkeep;
  readonly messages: MailMessages;
  readonly folders: MailFolders;
  readonly threads: MailThreads;
  /** Says which conversation of Airdust a message of Apple Mail belongs to. */
  readonly nameThreads: (db: StoreDb["db"]) => (env: MailEnvelopeRecord) => string;
  /** The initials and colour that stand in for a picture of who sent a message. */
  readonly describeSender: (env: MailEnvelopeRecord) => {
    readonly initials: string;
    readonly tint: string;
  };
  /** Says whether the person deleted the conversation of a message in Airdust. */
  readonly readDeletedCheck: (db: StoreDb["db"]) => (env: MailEnvelopeRecord) => boolean;
}
