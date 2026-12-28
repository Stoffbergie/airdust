// @effect-diagnostics nodeBuiltinImport:off globalDate:off cryptoRandomUUID:off
import * as NodeCrypto from "node:crypto";

import type { AgentSendPolicy, MailReplyTargets } from "@airdust/contracts";
import { type MailAddress, parseMailAddresses } from "@airdust/shared/mailAddresses";
import { findShownMessage } from "@airdust/shared/mailMessageId";

import { shownMessageId, type StoredMailIdentity } from "../adapters/mail/mailIdentity.ts";
import { isKnownCorrespondent, mayAnswerByItself } from "../outbox/agentSendPolicy.ts";
import { isAnswered } from "../outbox/alreadyAnswered.ts";
import {
  canReadHeaders,
  queryReplyTargets,
  queryReplyThreading,
  toReplySubject,
} from "../outbox/replyContext.ts";
import { insertDraftInboxRow } from "./draftInboxRow.ts";
import {
  type AuthoredMailMessage,
  queryShownThread,
  queryThreadMessages,
} from "./MailThreadMessages.ts";
import { findNamedItemId } from "./OpenedItemQuery.ts";
import { sqlGet } from "./queryRows.ts";
import { filterAccounts } from "./ScopedItem.ts";
import { buildVisibleItemCondition } from "./SearchEntityQueries.ts";
import type { StoreDb } from "./StoreDb.ts";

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

type DraftProblem =
  | "notFound"
  | "unknownMessage"
  | "notAllowedHere"
  | "alreadyWaiting"
  | "alreadyAnswered"
  | "noRecipient"
  | "incomplete"
  | "unknownRecipient";

/** A reply that now waits for the person, or why there is none. */
export type DraftReplyOutcome =
  | {
      readonly ok: true;
      readonly id: string;
      readonly accountId: string;
      readonly to: string;
      readonly subject: string;
    }
  | { readonly ok: false; readonly problem: DraftProblem };

interface AnswerableMail {
  readonly threadId: string;
  readonly accountId: string;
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

/** The message that was named, or the one Reply acts on in a conversation. */
function readAnsweredMessage(
  store: StoreDb,
  mail: AnswerableMail,
): AuthoredMailMessage | undefined {
  const context = { db: store.db, nowMs: Date.now() };
  if (mail.messageId !== undefined) {
    const [named] = queryThreadMessages(context, mail, new Set([mail.messageId]));
    return named;
  }
  const { messages, messageToAnswerId = "" } = queryShownThread(context, mail);
  return findShownMessage(messages, messageToAnswerId);
}

function isAlreadyWaiting(store: StoreDb, agentId: string, mail: AnswerableMail): boolean {
  const waiting = sqlGet(
    store.db,
    `SELECT 1 FROM drafts d JOIN inbox_items i ON i.id = d.inbox_id
     WHERE d.agent_id = ? AND d.account_id = ? AND d.state = 'pending_review'
       AND i.state IN ('open', 'snoozed') AND json_extract(d.reply_json, '$.threadId') = ?`,
    agentId,
    mail.accountId,
    mail.threadId,
  );
  return waiting !== undefined;
}

/** Says why a connection may not answer this message, or nothing when it may. */
function findObstacle(
  store: StoreDb,
  agentId: string,
  {
    mail,
    answered,
    isSending,
  }: {
    readonly mail: AnswerableMail;
    readonly answered: AuthoredMailMessage;
    readonly isSending: boolean;
  },
): DraftProblem | undefined {
  if (isAlreadyWaiting(store, agentId, mail)) return "alreadyWaiting";
  if (!isSending) return undefined;
  if (isAnswered(store, { ...mail, answeredItemId: answered.id })) return "alreadyAnswered";
  const isComplete = !answered.isPartial && canReadHeaders(store, answered.id);
  return isComplete ? undefined : "incomplete";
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

interface WrittenReply {
  readonly connectionId: string;
  readonly mail: AnswerableMail;
  readonly answered: AuthoredMailMessage;
  readonly targets: MailReplyTargets;
  readonly recipients: ReadonlyArray<MailAddress>;
  readonly subject: string;
  readonly text: string;
  readonly link: DraftReplyLink;
}

function describeRecipients({ answered, recipients }: WrittenReply): string {
  return JSON.stringify(
    recipients.map(({ name, address }) => ({
      name: name || address,
      email: address,
      initials: (name || address).slice(0, 2).toUpperCase(),
      tint: answered.tint,
      knownCorrespondent: true,
    })),
  );
}

function saveWrittenReply(store: StoreDb, reply: WrittenReply): string {
  const { mail, subject, text } = reply;
  const short = NodeCrypto.randomUUID().slice(-12);
  const inboxId = `draft-agent-${short}`;
  const draftId = `dr-${short}`;
  const draftRef = `airdust:draft/${short}`;
  const now = Date.now();
  const connection = sqlGet<{ readonly name: string; readonly client: string }>(
    store.db,
    `SELECT name, client FROM connections WHERE id = ?`,
    reply.connectionId,
  );
  if (connection === undefined) throw new Error("This connection no longer exists");
  const [first] = reply.recipients;
  store.transaction(() => {
    store.db
      .prepare(
        `INSERT INTO drafts(
           id, inbox_id, draft_ref, kind, account_id, account_address, agent_id, agent_name,
           agent_client, created_time, subject, to_json, parent_context_json, closing_text,
           reply_json, state, updated_at
         ) VALUES (?, ?, ?, 'mail', ?, ?, ?, ?, ?, 'Just now', ?, ?, ?, ?, ?, 'pending_review', ?)`,
      )
      .run(
        draftId,
        inboxId,
        draftRef,
        mail.accountId,
        mail.address,
        reply.connectionId,
        connection.name,
        connection.client,
        subject,
        describeRecipients(reply),
        describeAnswered(reply),
        text,
        JSON.stringify(reply.link),
        now,
      );
    insertDraftInboxRow(store, {
      inboxId,
      accountId: mail.accountId,
      accountAddress: mail.address,
      draftId,
      draftRef,
      agentClient: connection.client,
      recipientName: first?.name || first?.address || "",
      subject,
      body: text,
      now,
    });
  });
  store.bumpRevision();
  return inboxId;
}

/** Whether a reply may go to these people. One that nobody looks at also depends on the sender. */
function areAllowed(
  store: StoreDb,
  reply: {
    readonly sendPolicy: AgentSendPolicy | undefined;
    readonly accountId: string;
    readonly sender: string;
    readonly recipients: ReadonlyArray<MailAddress>;
  },
): boolean {
  const { sendPolicy, accountId, sender } = reply;
  const addresses = reply.recipients.map(({ address }) => address);
  return sendPolicy === undefined
    ? addresses.every((address) => isKnownCorrespondent(store, accountId, address))
    : [sender, ...addresses].every((address) =>
        mayAnswerByItself(store, sendPolicy, accountId, address),
      );
}

/**
 * Leaves a reply waiting for the person, on behalf of a connection. The connection chooses the mail
 * and the words. The mailbox and the recipients follow from the mail, and nothing goes out. The id
 * of a message answers that message, the id of a conversation the one Reply acts on.
 */
export function createAgentReplyDraft(
  store: StoreDb,
  request: {
    readonly connectionId: string;
    /** The accounts the connection reads, and those of them it may do this in. */
    readonly accountIds: ReadonlyArray<string>;
    readonly allowedIds: ReadonlyArray<string>;
    /** Who may be answered, for a reply that goes out without being looked at. */
    readonly sendPolicy?: AgentSendPolicy | undefined;
    readonly mailId: string;
    readonly text: string;
  },
): DraftReplyOutcome {
  const { connectionId, accountIds, mailId, text, sendPolicy } = request;
  const mail =
    findNamedMessage(store, accountIds, mailId) ?? findNamedConversation(store, accountIds, mailId);
  const answered = mail && readAnsweredMessage(store, mail);
  if (mail === undefined || answered === undefined) {
    const isMessageId = mailId.startsWith("mail-row-");
    return { ok: false, problem: isMessageId ? "unknownMessage" : "notFound" };
  }
  if (!request.allowedIds.includes(mail.accountId)) return { ok: false, problem: "notAllowedHere" };
  const isSending = sendPolicy !== undefined;
  const obstacle = findObstacle(store, connectionId, { mail, answered, isSending });
  if (obstacle !== undefined) return { ok: false, problem: obstacle };
  const targets = queryReplyTargets(store, answered);
  const recipients = parseMailAddresses(targets?.reply ?? "").addresses;
  if (targets === undefined || recipients.length === 0)
    return { ok: false, problem: "noRecipient" };
  const sender = answered.senderEmail;
  if (!areAllowed(store, { sendPolicy, accountId: mail.accountId, sender, recipients }))
    return { ok: false, problem: "unknownRecipient" };
  const threading = queryReplyThreading(store, answered.id, mail.subject);
  const subject = toReplySubject(threading.subject);
  const link: DraftReplyLink = {
    threadId: mail.threadId,
    answeredItemId: answered.id,
    sender,
    inReplyTo: threading.inReplyTo,
    references: threading.references,
  };
  const reply = { connectionId, mail, answered, targets, recipients, subject, text, link };
  const id = saveWrittenReply(store, reply);
  return { ok: true, id, accountId: mail.accountId, to: targets.reply, subject };
}
