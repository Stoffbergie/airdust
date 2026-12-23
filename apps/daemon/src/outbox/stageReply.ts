import { stageMailReply } from "../store/InboxMutations.ts";
import { queryMailThreadDetail } from "../store/MailDetailQuery.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { SignedMail } from "./mailSignature.ts";
import { saveQuote } from "./originalMail.ts";
import { toReplySubject } from "./outboxPolicy.ts";
import type { OutgoingFile } from "./outgoingFiles.ts";
import { findThreadMessage, queryReplyTargets, queryReplyThreading } from "./replyContext.ts";

/** A reply as written, before it is tied to the message it answers. */
export interface ReplyInput extends SignedMail {
  readonly inboxId: string;
  readonly accountId: string;
  readonly accountAddress: string;
  readonly body: string;
  readonly to?: string | undefined;
  readonly cc: string;
  readonly replyToItemId?: string | undefined;
  readonly replyMode?: string | undefined;
  readonly attachments: ReadonlyArray<OutgoingFile>;
}

/** Stages a reply with its recipients, subject and threading fixed to the message on screen. */
export function stageReplyToThread(
  store: StoreDb,
  dataDir: string,
  input: ReplyInput,
): { readonly outboxId: string; readonly state: string } {
  const { replyToItemId, ...reply } = input;
  const detail = queryMailThreadDetail(store.db, input.inboxId);
  const answered = findThreadMessage(detail, replyToItemId);
  const threading = queryReplyThreading(store, answered.id, detail?.subject ?? "");
  return stageMailReply(store, {
    ...reply,
    to: input.to ?? queryReplyTargets(store, answered)?.reply ?? "",
    subject: toReplySubject(threading.subject),
    inReplyTo: threading.inReplyTo,
    references: threading.references,
    answeredItemId: answered.id,
    original: saveQuote(store, dataDir, answered.id),
  });
}
