import type {
  InboxTriageResult,
  MacAppState,
  MailAccessNews,
  RefusedMailMove,
} from "@airdust/contracts";

import type { DaemonRpcContext } from "../server/DaemonRpcHandlers.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { MacAppModule } from "./appModule.ts";
import type { NormalizedMailPayload, OutboxDeliveryOutcome } from "./outbox/outboxPolicy.ts";
import type { SendCheck } from "./outbox/sendPermission.ts";

/** The folder of its own account that a conversation goes to, made first when it is new. */
export interface MailTargetFolder {
  readonly name: string;
  readonly path: ReadonlyArray<string>;
  readonly isNew: boolean;
  /** Set for a move back: to the inbox, whatever that is called, of a mail from this person. */
  readonly backFrom?: string | undefined;
  /** The copies that a move back leaves where they are, such as in Sent, by their row ids. */
  readonly otherCopies?: ReadonlyArray<string> | undefined;
}

/** What Apple Mail can be asked to do with a conversation. */
export type MailWritebackAction =
  | "markRead"
  | "markUnread"
  | "flag"
  | "unflag"
  | "trash"
  | "archive"
  | "folder";

/** A change for Apple Mail to make. Only a move to a folder names one. */
export type MailChange =
  | { readonly action: Exclude<MailWritebackAction, "folder"> }
  | { readonly action: "folder"; readonly folder: MailTargetFolder };

/** Whether mail comes back, was never given to Apple Mail, or is not certain where it came from. */
export type MailMoveBack = "coming" | "none" | "unsure";

/** Files conversations in Apple Mail. */
export interface MailFiling {
  /** Reads which folder a conversation goes to: one of its own account, or a new one there. */
  readonly requireTargetFolder: (
    ctx: DaemonRpcContext,
    params: Record<string, unknown>,
  ) => MailTargetFolder;
  /** Forgets the move of a conversation that Apple Mail has not been given yet. */
  readonly dropWaitingMove: (store: StoreDb, inboxId: string) => void;
  /** Hands over the moves Apple Mail refused, each of them once. */
  readonly takeRefusedMoves: (store: StoreDb) => Array<RefusedMailMove>;
  /** Drops what has not reached Apple Mail yet, except what was read or marked unread. */
  readonly discardWaiting: (store: StoreDb) => boolean;
}

/** Carries what happens to conversations here to Apple Mail, also when that is closed for a while. */
export interface MailTriage {
  /** Queues a change for Apple Mail. A move waits a little, so that it can be taken back. */
  readonly record: (inboxId: string, change: MailChange) => InboxTriageResult["mail"];
  /** Takes a move back. Returns false when Apple Mail may already have it. */
  readonly cancelMove: (inboxId: string) => boolean;
  /** The folder that a conversation is on its way to, while Apple Mail was not asked yet. */
  readonly readWaitingFolder: (inboxId: string) => MailTargetFolder | undefined;
  /** Has Apple Mail move back what it was given since the move with this number. */
  readonly moveBack: (inboxId: string, since: number | undefined) => MailMoveBack;
  /** The number of the last move of a conversation that was asked for, higher than earlier ones. */
  readonly readMoveId: (inboxId: string) => number | undefined;
  /** Tells once that macOS stopped a queued move, or lets Airdust change Apple Mail again. */
  readonly takeAccessNews: () => MailAccessNews | null;
}

/** Keeps Apple Mail running out of sight, and shows or hides it. */
export interface MailInBackground {
  readonly start: () => void;
  readonly followAccounts: () => void;
  /** How Mail runs, or nothing while that is unknown or no mail is read from it. */
  readonly view: () => MacAppState | undefined;
  readonly show: () => Promise<void>;
  readonly hide: () => Promise<void>;
  /** Restarts a Mail that runs out of sight, and says whether it did. */
  readonly restart: () => Promise<boolean>;
}

/** Whether Apple Mail answers, which is asked before it gets the first mail. */
export interface MailAnswers {
  /** "quiet" once it is worth telling that it does not. Asks if needed. */
  readonly check: () => "asked" | "quiet" | "answered";
  readonly isQuiet: boolean;
  /** When Mail was last found to answer, and so to be open. */
  readonly answeredSinceMs: number;
  /** Has Mail asked once more before the next mail, also when it answered before. */
  readonly askAgain: () => void;
}

/** What writing to Apple Mail needs, and who is told about it. */
export interface MailWriterOptions {
  readonly store: StoreDb;
  readonly mode: "live" | "local-fixtures";
  /** Whether a mail still waits for an answer of Apple Mail. */
  readonly isMailWaiting: () => boolean;
  readonly onAnswer: () => void;
  readonly onChanged: () => void;
}

/** Everything that Apple Mail is asked to do, one thing after the other. */
export interface MailWriter {
  readonly triage: MailTriage;
  /** Only there for real accounts. */
  readonly background: MailInBackground | undefined;
  readonly answers: MailAnswers;
  /**
   * Sends one mail of the outbox, which only `outboxDispatcher.ts` may ask for. Asks `findRefusal`
   * right before Apple Mail gets it.
   */
  readonly deliver: (
    mail: NormalizedMailPayload,
    options: { readonly dataDir: string; readonly findRefusal: SendCheck },
  ) => Promise<OutboxDeliveryOutcome>;
  /**
   * Asks Apple Mail which mails it still has to deliver, by their Message-ID without its brackets.
   * Nothing when it does not say.
   */
  readonly readOutbox: (isCurrent: () => boolean) => Promise<ReadonlySet<string> | undefined>;
  readonly dispose: () => void;
}

/** A signature as Apple Mail has it, with its pictures inside the HTML. */
export interface MailSignature {
  readonly text: string;
  readonly html: string;
}

/** Everything the rest of the daemon may ask of Mail, apart from reading, which `MailReader` does. */
export interface MailApp extends MacAppModule {
  readonly id: "mail";
  readonly filing: MailFiling;
  readonly makeWriter: (options: MailWriterOptions) => MailWriter;
  /**
   * Whether Apple Mail has a message among its sent mail, of every account when none is named.
   * Nothing when that cannot be told.
   */
  readonly hasSentCopy: (messageId: string, accountId?: string) => boolean | undefined;
  /** Reads the signature Apple Mail uses for an account, or nothing when there is none to read. */
  readonly readSignature: (accountId: string) => MailSignature | undefined;
}
