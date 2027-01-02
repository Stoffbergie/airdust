import { isSameShownMessage, messageMarkOf } from "@airdust/shared/mail/mailMessageId";

import { sqlAll, sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { getMailReader } from "../appModules.ts";
import { isChatWithSelf } from "../chat/store/list/chatWithSelf.ts";
import { DELETED_FLAG } from "../chat/store/list/shownInChannel.ts";
import { isThreadedByQuotes } from "../chat/store/messages/quotedThreads.ts";
import { isSameMail, shownFolderMessageId } from "../mail/store/mailIdentity.ts";
import type { MailEnvelopeRecord } from "../mailReading.ts";
import { toStoredMailFile } from "../mailThreads.ts";
import type { StoredMailFile, MailCopies } from "../mailThreads.ts";

/** A message that a connection answers by itself, and where it is. */
export interface AnsweredMessage {
  readonly accountId: string;
  /** The conversation of a mail. */
  readonly threadId?: string | undefined;
  /** The chat of a message, and the message that starts the thread it is answered in. */
  readonly channelId?: string | undefined;
  readonly parentId?: string | undefined;
  readonly answeredItemId: string;
}

/** A message that nobody wrote after, with what it and its conversation are in every account. */
interface LastMessage {
  readonly at: number;
  /** What the ids end in that an answer can name it by. */
  readonly ids: ReadonlyArray<string>;
  readonly conversationIds: ReadonlyArray<string>;
}

/** The mails of a conversation in every account, as Apple Mail has them. None if it is unreadable. */
export function readConversation(
  store: StoreDb,
  { accountId, threadId, answeredItemId }: AnsweredMessage,
  copies?: MailCopies,
): ReadonlyArray<MailEnvelopeRecord> {
  const stored = sqlAll<StoredMailFile>(
    store.db,
    `SELECT external_id, account_id, global_key, sender_email, created_at, body_ref
     FROM items WHERE account_id = ? AND thread_id = ?`,
    accountId,
    threadId ?? "",
  );
  const unstored =
    stored.length === 0 ? getMailReader().messages.findByShownId(answeredItemId) : undefined;
  return getMailReader().threads.readInAllAccounts(
    unstored?.accountId === accountId ? [toStoredMailFile(unstored)] : stored,
    copies,
  );
}

/** Lists the marks a mail has in every account and folder it is in, also in the trash. */
function listMarks(mail: MailEnvelopeRecord): ReadonlyArray<string> {
  const copies = getMailReader().messages.findByMessageId(mail.rfcMessageId, {
    inEveryFolder: true,
  });
  return [mail, ...copies.filter((copy) => isSameMail(copy, mail))].map((copy) =>
    messageMarkOf(shownFolderMessageId(copy)),
  );
}

/** Finds a mail, or nothing when it is not there or not the last of its conversation. */
function findLastMail(store: StoreDb, message: AnsweredMessage): LastMessage | undefined {
  const mails = readConversation(store, message);
  const answered = mails.find((mail) =>
    isSameShownMessage(shownFolderMessageId(mail), message.answeredItemId),
  );
  if (answered === undefined) return undefined;
  const { dateReceivedMs: at } = answered;
  const isFollowed = mails.some((mail) => !isSameMail(mail, answered) && mail.dateReceivedMs >= at);
  if (isFollowed) return undefined;
  return { at, ids: listMarks(answered), conversationIds: [message.threadId ?? ""] };
}

/**
 * The same for a chat message, among the messages of its thread or of the whole chat. That is the
 * chat too where a thread is only made of quotes. The chat can show in several accounts, and the
 * ids of what is in it contain the id it has there.
 */
function findLastChatMessage(
  store: StoreDb,
  { channelId = "", parentId, answeredItemId }: AnsweredMessage,
  ownOutboxId: string | undefined,
): LastMessage | undefined {
  const copies = sqlAll<{ readonly id: string }>(
    store.db,
    `SELECT copy.id FROM containers chat
     JOIN containers copy ON copy.source = chat.source AND copy.external_id = chat.external_id
     WHERE chat.id = ?`,
    channelId,
  );
  const listCopies = (id: string) => copies.map((copy) => id.replace(channelId, copy.id));
  const ids = listCopies(answeredItemId);
  const threadId = isThreadedByQuotes(store.db, channelId) ? undefined : parentId;
  const conversationIds = listCopies(threadId ?? channelId);
  const answered = sqlGet<{ readonly at: number }>(
    store.db,
    `SELECT created_at AS at FROM items answered
     WHERE id = ?1 AND container_id = ?2 AND (flags_mask & ${String(DELETED_FLAG)}) = 0
       AND NOT EXISTS (SELECT 1 FROM items later
         WHERE later.${threadId === undefined ? "container_id" : "parent_item_id"} IN (
             SELECT value FROM json_each(?3))
           AND later.created_at >= answered.created_at
           AND later.id NOT IN (SELECT value FROM json_each(?4))
           AND later.id NOT IN (SELECT op_id FROM outbox
             WHERE coalesce(payload_json ->> '$.partOf', id) = ?5))`,
    answeredItemId,
    channelId,
    JSON.stringify(conversationIds),
    JSON.stringify(ids),
    ownOutboxId ?? null,
  );
  return answered && { at: answered.at, ids, conversationIds };
}

/**
 * Whether anything in the outbox answers this message, also what was stopped or may be sent. What
 * does not say which message it answers counts when it was written after this one.
 */
function hasAnswerInOutbox(
  store: StoreDb,
  { at, ids, conversationIds }: LastMessage,
  ownOutboxId: string | undefined,
): boolean {
  const answer = sqlGet(
    store.db,
    `WITH conversations AS (SELECT value FROM json_each(?3))
     SELECT 1 FROM outbox
     WHERE coalesce(payload_json ->> '$.partOf', id) IS NOT ?1 AND (
       EXISTS (SELECT 1 FROM json_each(?2)
         WHERE substr(payload_json ->> '$.answeredItemId', -length(value)) = value)
       OR (payload_json ->> '$.answeredItemId' IS NULL AND created_at >= ?4
         AND (payload_json ->> '$.threadId' IN conversations
           OR payload_json ->> '$.parentId' IN conversations
           OR payload_json ->> '$.channelId' IN conversations)
         AND (state <> 'cancelled' OR payload_json ->> '$.heldAs' = 'uncertain')))
     LIMIT 1`,
    ownOutboxId ?? null,
    JSON.stringify(ids),
    JSON.stringify(conversationIds),
    at,
  );
  return answer !== undefined;
}

/**
 * Whether a message has an answer or somebody wrote after it, so that a connection may not answer
 * it by itself any more. The same goes for a message that cannot be found now. The answer that is
 * about to go out does not count, nor do its other parts, and nothing does in the chat a person has
 * with themselves.
 */
export function isAnswered(
  store: StoreDb,
  message: AnsweredMessage,
  ownOutboxId?: string,
): boolean {
  if (message.channelId !== undefined && isChatWithSelf(store, message.channelId)) return false;
  const last =
    message.channelId === undefined
      ? findLastMail(store, message)
      : findLastChatMessage(store, message, ownOutboxId);
  if (last === undefined) return true;
  return hasAnswerInOutbox(store, last, ownOutboxId);
}
