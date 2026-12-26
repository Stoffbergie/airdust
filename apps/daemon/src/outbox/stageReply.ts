import { stageMailReply } from "../store/InboxMutations.ts";
import { type AuthoredMailThread, queryMailThreadDetail } from "../store/MailDetailQuery.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { SignedMail } from "./mailSignature.ts";
import { saveQuote } from "./originalMail.ts";
import { toReplySubject } from "./outboxPolicy.ts";
import type { OutgoingFile } from "./outgoingFiles.ts";
import { findThreadMessage, queryReplyTargets, queryReplyThreading } from "./replyContext.ts";
import type { MessageText } from "./writtenContent.ts";

/** A reply as written, before it is tied to the message it answers. */
export interface ReplyInput extends SignedMail, MessageText {
  readonly inboxId: string;
  readonly thread: AuthoredMailThread;
  readonly to?: string | undefined;
  readonly cc: string;
  readonly replyToItemId?: string | undefined;
  readonly replyMode?: string | undefined;
  readonly attachments: ReadonlyArray<OutgoingFile>;
}

/** Reads the conversation a reply is for, which also says the account it goes out from. */
export function requireMailThread(store: StoreDb, inboxId: string): AuthoredMailThread {
  const thread = queryMailThreadDetail(store.db, inboxId);
  if (thread === undefined) throw new Error("This message is no longer available");
  return thread;
}

/** Stages a reply with its recipients, subject and threading fixed to the message on screen. */
export function stageReplyToThread(
  store: StoreDb,
  dataDir: string,
  input: ReplyInput,
): { readonly outboxId: string; readonly state: string } {
  const { replyToItemId, thread, ...reply } = input;
  const answered = findThreadMessage(thread, replyToItemId);
  const threading = queryReplyThreading(store, answered.id, thread.subject);
  return stageMailReply(store, {
    ...reply,
    threadId: thread.threadId,
    accountId: thread.accountId,
    accountAddress: thread.accountAddress,
    to: input.to ?? queryReplyTargets(store, answered)?.reply ?? "",
    subject: toReplySubject(threading.subject),
    inReplyTo: threading.inReplyTo,
    references: threading.references,
    answeredItemId: answered.id,
    original: saveQuote(store, dataDir, answered.id),
  });
}
