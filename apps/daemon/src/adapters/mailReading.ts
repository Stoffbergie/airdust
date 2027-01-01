import type { SearchHitView } from "@airdust/contracts";

import type { SearchContext } from "../store/SearchEngine.ts";
import type { StoreDb } from "../store/StoreDb.ts";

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

/** What the rest of the daemon may read of mail, whether Airdust stored it or not. */
export interface MailReader {
  readonly search: MailSearch;
  readonly upkeep: MailSearchUpkeep;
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
