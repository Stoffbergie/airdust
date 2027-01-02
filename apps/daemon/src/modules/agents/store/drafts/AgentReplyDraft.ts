// @effect-diagnostics globalDate:off
import type { AvatarTint, MailReplyTargets } from "@airdust/contracts";
import { type MailAddress, parseMailAddresses } from "@airdust/shared/mail/mailAddresses";
import { findShownMessage } from "@airdust/shared/mail/mailMessageId";

import { sqlGet } from "../../../../store/queryRows.ts";
import type { StoreDb } from "../../../../store/StoreDb.ts";
import { getMailReader } from "../../../appModules.ts";
import { findChatToAnswer } from "../../../chat/store/list/chatToAnswer.ts";
import { findNamedItemId } from "../../../inbox/store/OpenedItemQuery.ts";
import { shownMessageId, type StoredMailIdentity } from "../../../mail/store/mailIdentity.ts";
import type { AuthoredMailMessage, MailThreadKey } from "../../../mailThreads.ts";
import {
  queryReplyTargets,
  queryReplyThreading,
  toReplySubject,
} from "../../../outbox/mail/replyContext.ts";
import { buildVisibleItemCondition } from "../../../search/SearchEntityQueries.ts";
import { filterAccounts } from "../../scoped/ScopedItem.ts";
import { createAgentChatDraft } from "./AgentChatDraft.ts";
import { type AgentText, insertAgentDraft } from "./agentDraftRow.ts";
import { refuseMentions } from "./agentMentions.ts";
import { type DraftReplyOutcome, findObstacle, type ReplyRequest } from "./agentReplyRequest.ts";

const EXCERPT_LENGTH = 1_200;

/** What a draft needs to go out as a reply to the message it answers. */
export interface DraftReplyLink {
  readonly threadId: string;
  readonly answeredItemId: string;
  /** Who wrote that message. Its Reply-To can name somebody else. */
  readonly sender?: string | undefined;
  readonly inReplyTo?: string | undefined;
  readonly references: string;
}

interface AnswerableMail extends MailThreadKey {
  readonly subject: string;
  readonly address: string;
  /** The message that was named. Nothing when the whole conversation was. */
  readonly messageId?: string | undefined;
}

/**
 * Finds the message an id was given for. The number of a message alone is not enough, because a
 * rebuilt index gives it to another one.
 */
function findNamedMessage(
  store: StoreDb,
  accountIds: ReadonlyArray<string>,
  id: string,
): AnswerableMail | undefined {
  const itemId = findNamedItemId(store.db, id);
  if (itemId === undefined || itemId === id) return undefined;
  const accounts = filterAccounts(accountIds);
  const row = sqlGet<StoredMailIdentity & Omit<AnswerableMail, "messageId">>(
    store.db,
    `SELECT i.thread_id AS threadId, i.account_id AS accountId, i.subject, a.address,
            i.external_id, i.account_id, i.global_key, i.sender_email, i.created_at
     FROM items i JOIN accounts a ON a.id = i.account_id
     WHERE i.id = ? AND i.source = 'mail' AND ${accounts.sql} AND a.enabled = 1
       AND a.address != '' AND ${buildVisibleItemCondition("i")}`,
    itemId,
    ...accounts.ids,
  );
  if (row === undefined) return undefined;
  const { threadId, accountId, subject, address } = row;
  return {
    threadId,
    accountId,
    subject,
    address,
    messageId: shownMessageId({ ...row, id: itemId }),
  };
}

/** Finds a mail that only Apple Mail has, such as an archived one. */
function findNamedFolderMail(
  store: StoreDb,
  accountIds: ReadonlyArray<string>,
  id: string,
): AnswerableMail | undefined {
  const mail = getMailReader().threads.findFolderMail(store.db, accountIds, id);
  const account = sqlGet<{ readonly address: string }>(
    store.db,
    `SELECT address FROM accounts WHERE id = ? AND enabled = 1 AND address != ''`,
    mail?.accountId ?? "",
  );
  return mail && account && { ...mail, address: account.address };
}

function findNamedConversation(
  store: StoreDb,
  accountIds: ReadonlyArray<string>,
  id: string,
): AnswerableMail | undefined {
  const accounts = filterAccounts(accountIds);
  return sqlGet<AnswerableMail>(
    store.db,
    `SELECT n.thread_id AS threadId, n.account_id AS accountId, n.title AS subject, a.address
     FROM inbox_items n JOIN accounts a ON a.id = n.account_id
     WHERE n.id = ? AND n.kind = 'mail' AND n.state != 'deleted' AND ${accounts.sql}
       AND a.enabled = 1 AND a.address != ''`,
    id,
    ...accounts.ids,
  );
}

function findMailToAnswer(
  store: StoreDb,
  accountIds: ReadonlyArray<string>,
  id: string,
): AnswerableMail | undefined {
  return (
    findNamedMessage(store, accountIds, id) ??
    findNamedFolderMail(store, accountIds, id) ??
    findNamedConversation(store, accountIds, id)
  );
}

/** The message that was named, or the one Reply acts on in a conversation. */
function readAnsweredMessage(
  store: StoreDb,
  mail: AnswerableMail,
): AuthoredMailMessage | undefined {
  const context = { db: store.db, nowMs: Date.now() };
  if (mail.messageId !== undefined) {
    const { messages } = getMailReader().threads.readShown(context, mail);
    const { id = "" } = findShownMessage(messages, mail.messageId) ?? {};
    return getMailReader().threads.readMessages(context, mail, new Set([id]))[0];
  }
  const { messages, messageToAnswerId = "" } = getMailReader().threads.readShown(context, mail);
  return findShownMessage(messages, messageToAnswerId);
}

function describeAnswered({ answered: message, targets, mail }: WrittenReply): string {
  const text = message.bodyParagraphs.join("\n\n");
  const receivers = [...message.to, ...message.cc].map(({ name }) => name);
  return JSON.stringify({
    author: message.senderName,
    recipientsLine: `to ${receivers.join(", ") || mail.address}`,
    time: message.time,
    initials: message.initials,
    tint: message.tint,
    avatarUrl: message.avatarUrl,
    excerpt: text.slice(0, EXCERPT_LENGTH),
    isExcerptCut: text.length > EXCERPT_LENGTH,
    isSenderOnly: targets.isSenderOnly,
  });
}

interface WrittenReply extends AgentText {
  readonly connectionId: string;
  readonly session: string | undefined;
  readonly mail: AnswerableMail;
  readonly answered: AuthoredMailMessage;
  readonly targets: MailReplyTargets;
  readonly recipients: ReadonlyArray<MailAddress>;
  readonly subject: string;
  readonly link: DraftReplyLink;
}

export function describeRecipients(
  recipients: ReadonlyArray<MailAddress>,
  tint: AvatarTint,
): string {
  return JSON.stringify(
    recipients.map(({ name, address }) => ({
      name: name || address,
      email: address,
      initials: (name || address).slice(0, 2).toUpperCase(),
      tint,
      knownCorrespondent: true,
    })),
  );
}

function saveWrittenReply(store: StoreDb, reply: WrittenReply): string {
  const { connectionId, mail, subject, text, written, files, isHeld } = reply;
  const [first] = reply.recipients;
  return insertAgentDraft(store, {
    connectionId,
    session: reply.session,
    accountId: mail.accountId,
    accountAddress: mail.address,
    subject,
    text,
    written,
    files,
    isHeld,
    receiver: first?.name || first?.address || "",
    toJson: describeRecipients(reply.recipients, reply.answered.tint),
    answeredJson: describeAnswered(reply),
    replyJson: JSON.stringify(reply.link),
  });
}

function createMailDraft(store: StoreDb, request: ReplyRequest): DraftReplyOutcome {
  const { connectionId, accountIds, itemId, text, written, files, isHeld } = request;
  const mail = findMailToAnswer(store, accountIds, itemId);
  const answered = mail && readAnsweredMessage(store, mail);
  if (mail === undefined || answered === undefined) {
    const isMessageId = /^(?:mail|folder)-row-/.test(itemId);
    return { ok: false, problem: isMessageId ? "unknownMessage" : "notFound" };
  }
  if (!request.allowedIds.includes(mail.accountId)) return { ok: false, problem: "notAllowedHere" };
  if (request.isQuoted === true) return { ok: false, problem: "cannotQuote" };
  refuseMentions(request);
  const { accountId, threadId } = mail;
  const obstacle = findObstacle(store, request, {
    accountId,
    threadId,
    answeredItemId: answered.id,
    isPartial: answered.isPartial,
  });
  if (obstacle !== undefined) return { ok: false, problem: obstacle };
  const targets = queryReplyTargets(store, answered);
  const recipients = parseMailAddresses(targets?.reply ?? "").addresses;
  if (targets === undefined || recipients.length === 0)
    return { ok: false, problem: "noRecipient" };
  const sender = answered.senderEmail;
  const threading = queryReplyThreading(store, answered.id, mail.subject);
  const subject = toReplySubject(threading.subject);
  const link: DraftReplyLink = {
    threadId: mail.threadId,
    answeredItemId: answered.id,
    sender,
    inReplyTo: threading.inReplyTo,
    references: threading.references,
  };
  const id = saveWrittenReply(store, {
    connectionId,
    session: request.session,
    mail,
    answered,
    targets,
    recipients,
    subject,
    text,
    written,
    files,
    isHeld,
    link,
  });
  return { ok: true, id, accountId: mail.accountId, to: targets.reply, subject, text };
}

/** Who an answer to a mail goes to first. */
export function findMailReceiver(
  store: StoreDb,
  accountIds: ReadonlyArray<string>,
  id: string,
): (MailAddress & { readonly accountId: string }) | undefined {
  const mail = findMailToAnswer(store, accountIds, id);
  const answered = mail && readAnsweredMessage(store, mail);
  const targets = answered && queryReplyTargets(store, answered);
  const [first] = parseMailAddresses(targets?.reply ?? "").addresses;
  return mail && first && { ...first, accountId: mail.accountId };
}

/**
 * Leaves a reply waiting for the person, on behalf of a connection. The connection chooses the
 * message and the words. The account and who gets it follow from the message, and nothing goes out.
 * The id of a message answers that message, the id of a conversation the one Reply acts on.
 */
export function createAgentReplyDraft(store: StoreDb, request: ReplyRequest): DraftReplyOutcome {
  const chat = findChatToAnswer(store, request.accountIds, request.itemId);
  if (chat === "unknownMessage") return { ok: false, problem: chat };
  return chat === undefined
    ? createMailDraft(store, request)
    : createAgentChatDraft(store, request, chat);
}
