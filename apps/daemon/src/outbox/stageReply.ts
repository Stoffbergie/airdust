import { stageMailReply } from "../store/InboxMutations.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { saveQuote } from "./originalMail.ts";
import { toReplySubject } from "./outboxPolicy.ts";
import type { OutgoingFile } from "./outgoingFiles.ts";
import {
  findThreadMessage,
  queryMailThreadWithReplyTargets,
  queryReplyThreading,
} from "./replyContext.ts";

/** A reply as written, before it is tied to the message it answers. */
export interface ReplyInput {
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
  const detail = queryMailThreadWithReplyTargets(store, input.inboxId);
  const answered = findThreadMessage(detail?.messages, replyToItemId);
  const threading = queryReplyThreading(store, answered.id, detail?.subject ?? "");
  return stageMailReply(store, {
    ...reply,
    to: input.to ?? detail?.replyTargets?.reply ?? "",
    subject: toReplySubject(threading.subject),
    inReplyTo: threading.inReplyTo,
    references: threading.references,
    original: saveQuote(store, dataDir, answered.id),
  });
}
