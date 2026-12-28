import { isSameShownMessage, messageMarkOf } from "@airdust/shared/mailMessageId";

import type { MailEnvelopeRecord } from "../adapters/mail/envelopeReader.ts";
import { readConversationOfAllAccounts } from "../adapters/mail/mailConversation.ts";
import { readMailByMessageId } from "../adapters/mail/mailFolderEnvelope.ts";
import { isSameMail, shownFolderMessageId } from "../adapters/mail/mailIdentity.ts";
import type { StoredMailFile } from "../adapters/mail/storedMailFiles.ts";
import { sqlAll, sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";

/** A message that a connection answers by itself, and where it is. */
export interface AnsweredMessage {
  readonly accountId: string;
  readonly threadId: string;
  readonly answeredItemId: string;
}

/** Lists the marks a mail has in every account and folder, also the trash, as an answer names one. */
function listMarks(mail: MailEnvelopeRecord): ReadonlyArray<string> {
  const copies = readMailByMessageId(mail.rfcMessageId, { inEveryFolder: true });
  return [mail, ...copies.filter((copy) => isSameMail(copy, mail))].map((copy) =>
    messageMarkOf(shownFolderMessageId(copy)),
  );
}

/**
 * Whether anything in the outbox answers this message, also what was stopped or may be sent. What
 * does not say which message it answers counts when it was written after this one.
 */
function hasAnswerInOutbox(
  store: StoreDb,
  { accountId, threadId }: AnsweredMessage,
  options: {
    readonly answered: MailEnvelopeRecord;
    readonly ownOutboxId: string | undefined;
  },
): boolean {
  const answer = sqlGet(
    store.db,
    `SELECT 1 FROM outbox
     WHERE id IS NOT ?1 AND (
       EXISTS (SELECT 1 FROM json_each(?2)
         WHERE substr(payload_json ->> '$.answeredItemId', -length(value)) = value)
       OR (payload_json ->> '$.answeredItemId' IS NULL
         AND account_id = ?3 AND payload_json ->> '$.threadId' = ?4 AND created_at >= ?5
         AND (state <> 'cancelled' OR payload_json ->> '$.heldAs' = 'uncertain')))
     LIMIT 1`,
    options.ownOutboxId ?? null,
    JSON.stringify(listMarks(options.answered)),
    accountId,
    threadId,
    options.answered.dateReceivedMs,
  );
  return answer !== undefined;
}

/** The mails of a conversation in every account, as Apple Mail has them. None if it is unreadable. */
function readConversation(
  store: StoreDb,
  { accountId, threadId }: AnsweredMessage,
): ReadonlyArray<MailEnvelopeRecord> {
  const stored = sqlAll<StoredMailFile>(
    store.db,
    `SELECT external_id, account_id, global_key, sender_email, created_at, body_ref
     FROM items WHERE account_id = ? AND thread_id = ?`,
    accountId,
    threadId,
  );
  return readConversationOfAllAccounts(stored);
}

/**
 * Whether a message has an answer or somebody wrote after it, so that a connection may not answer
 * it by itself any more. The same goes for a message that cannot be found now. The answer that is
 * about to go out does not count.
 */
export function isAnswered(
  store: StoreDb,
  message: AnsweredMessage,
  ownOutboxId?: string,
): boolean {
  const mails = readConversation(store, message);
  const answered = mails.find((mail) =>
    isSameShownMessage(shownFolderMessageId(mail), message.answeredItemId),
  );
  if (answered === undefined) return true;
  const isFollowed = mails.some(
    (mail) => !isSameMail(mail, answered) && mail.dateReceivedMs >= answered.dateReceivedMs,
  );
  return isFollowed || hasAnswerInOutbox(store, message, { answered, ownOutboxId });
}
