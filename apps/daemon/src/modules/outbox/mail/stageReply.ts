import { KnownFailure } from "@airdust/shared/app/knownFailure";

import type { StoreDb } from "../../../store/StoreDb.ts";
import { getMailReader } from "../../appModules.ts";
import { stageMailReply, validateMailRecipients } from "../../inbox/store/InboxMutations.ts";
import type { AuthoredMailThread } from "../../mailThreads.ts";
import type { OutgoingFile } from "../outgoingFiles.ts";
import type { MessageText } from "../writtenContent.ts";
import type { SignedMail } from "./mailSignature.ts";
import { saveQuote } from "./originalMail.ts";
import {
  findThreadMessage,
  queryReplyTargets,
  queryReplyThreading,
  toReplySubject,
} from "./replyContext.ts";

/** A reply as written, before it is tied to the message it answers. */
export interface ReplyInput extends SignedMail, MessageText {
  readonly inboxId: string;
  readonly thread: AuthoredMailThread;
  readonly to?: string | undefined;
  readonly cc: string;
  readonly bcc: string;
  /** Left out for the subject of the message it answers. */
  readonly subject?: string | undefined;
  readonly replyToItemId?: string | undefined;
  readonly replyMode?: string | undefined;
  readonly attachments: ReadonlyArray<OutgoingFile>;
  /** Saves the account's signature once recipients are validated. */
  readonly sign?: (() => SignedMail) | undefined;
}

/** Reads the conversation a reply is for, which also says the account it goes out from. */
export function requireMailThread(store: StoreDb, inboxId: string): AuthoredMailThread {
  const thread = getMailReader().threads.readDetail(store.db, inboxId);
  if (thread === undefined) throw new KnownFailure("This message is no longer available");
  return thread;
}

/** Stages a reply with its recipients, subject and threading fixed to the message on screen. */
export function stageReplyToThread(
  store: StoreDb,
  dataDir: string,
  input: ReplyInput,
): { readonly outboxId: string; readonly state: string } {
  const { replyToItemId, thread, sign, ...reply } = input;
  const answered = findThreadMessage(thread, replyToItemId);
  const to = input.to ?? queryReplyTargets(store, answered, thread.subject)?.reply ?? "";
  validateMailRecipients({ to, cc: input.cc, bcc: input.bcc });
  const threading = queryReplyThreading(store, answered.id, thread.subject);
  const signed = sign ? sign() : {};
  return stageMailReply(store, {
    ...reply,
    ...signed,
    threadId: thread.threadId,
    accountId: thread.accountId,
    accountAddress: thread.accountAddress,
    to,
    subject: input.subject ?? toReplySubject(threading.subject),
    inReplyTo: threading.inReplyTo,
    references: threading.references,
    answeredItemId: answered.id,
    original: saveQuote(store, dataDir, answered.id),
  });
}
