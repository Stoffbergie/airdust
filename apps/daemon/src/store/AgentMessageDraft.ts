import { type MailAddress, requireMailAddresses } from "@airdust/shared/mailAddresses";

import { isKnownCorrespondent } from "../outbox/agentSendPolicy.ts";
import { isTooLong } from "./AgentChatDraft.ts";
import { insertAgentDraft } from "./agentDraftRow.ts";
import { describeRecipients } from "./AgentReplyDraft.ts";
import { type AllowedChat, findChatOf } from "./chatToAnswer.ts";
import { sqlAll } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

/** A message of its own that a connection wants to write, so not an answer. */
export interface MessageRequest {
  readonly connectionId: string;
  /** The accounts the connection reads, and those of them it may write drafts in. */
  readonly accountIds: ReadonlyArray<string>;
  readonly allowedIds: ReadonlyArray<string>;
  /** Mail addresses, or the id of a chat or of something in it. */
  readonly to: string;
  readonly subject: string;
  readonly text: string;
  readonly accountId?: string | undefined;
}

/** A message that now waits for the person, or why there is none. */
export type DraftMessageOutcome =
  | {
      readonly ok: true;
      readonly id: string;
      readonly accountId: string;
      readonly to: string;
      readonly subject: string;
      /** The chat it is written in. Nothing for a mail. */
      readonly channelId?: string | undefined;
    }
  | {
      readonly ok: false;
      readonly problem:
        | "notFound"
        | "notAllowedHere"
        | "whichAccount"
        | "alreadyWaiting"
        | "unknownRecipient"
        | "noSubject"
        | "subjectInChat"
        | "tooLong";
    };

interface WaitingMessage {
  readonly id: string;
  readonly subject: string;
  readonly text: string;
  readonly toJson: string;
}

/** Lists the new messages of a connection that wait for the person, in one chat or by mail. */
function listWaitingMessages(
  { db }: StoreDb,
  connectionId: string,
  { accountId, chatId }: { readonly accountId: string; readonly chatId?: string | undefined },
): ReadonlyArray<WaitingMessage> {
  return sqlAll<WaitingMessage>(
    db,
    `SELECT d.inbox_id AS id, d.subject, d.closing_text AS text, d.to_json AS toJson
     FROM drafts d JOIN inbox_items i ON i.id = d.inbox_id
     WHERE d.agent_id = ? AND d.account_id = ? AND d.channel_id IS ? AND d.reply_json IS NULL
       AND d.state = 'pending_review' AND i.state IN ('open', 'snoozed')`,
    connectionId,
    accountId,
    chatId ?? null,
  );
}

function createChatMessageDraft(
  store: StoreDb,
  request: MessageRequest,
  chat: AllowedChat,
): DraftMessageOutcome {
  const { connectionId, text } = request;
  const { id: channelId, accountId, accountAddress, name, source } = chat;
  if (!request.allowedIds.includes(accountId)) return { ok: false, problem: "notAllowedHere" };
  if (request.subject !== "") return { ok: false, problem: "subjectInChat" };
  if (isTooLong(source, text)) return { ok: false, problem: "tooLong" };
  const subject = `Message in ${name}`;
  const waiting = listWaitingMessages(store, connectionId, { accountId, chatId: channelId });
  const same = waiting.find((message) => message.text === text);
  if (same !== undefined) return { ok: true, id: same.id, accountId, to: name, subject, channelId };
  if (waiting.length > 0) return { ok: false, problem: "alreadyWaiting" };
  const id = insertAgentDraft(store, {
    connectionId,
    accountId,
    accountAddress,
    subject,
    text,
    receiver: name,
    toJson: "[]",
    chat: { id: channelId, name, source },
  });
  return { ok: true, id, accountId, to: name, subject, channelId };
}

/** Reads only the addresses. A name that a connection makes up could hide whose address it is. */
function readReceivers(to: string): ReadonlyArray<MailAddress> {
  try {
    return requireMailAddresses(to).map(({ address }) => ({ name: "", address }));
  } catch {
    return [];
  }
}

interface SendingAccount {
  readonly id: string;
  readonly address: string;
}

/** Finds the mail account to write from. It has to be named when the connection reads several. */
function findSendingAccount(
  store: StoreDb,
  { accountIds, allowedIds, accountId }: MessageRequest,
): SendingAccount | "notAllowedHere" | "whichAccount" {
  const accounts = sqlAll<SendingAccount>(
    store.db,
    `SELECT id, address FROM accounts
     WHERE id IN (SELECT value FROM json_each(?)) AND id = coalesce(?, id)
       AND source = 'mail' AND enabled = 1 AND address != ''`,
    JSON.stringify(accountIds),
    accountId ?? null,
  );
  const account = accounts.find(({ id }) => allowedIds.includes(id));
  if (account === undefined) return "notAllowedHere";
  return accounts.length > 1 ? "whichAccount" : account;
}

function createMailMessageDraft(store: StoreDb, request: MessageRequest): DraftMessageOutcome {
  const { connectionId, subject, text } = request;
  const receivers = readReceivers(request.to);
  const [first] = receivers;
  if (first === undefined) return { ok: false, problem: "notFound" };
  const account = findSendingAccount(store, request);
  if (typeof account === "string") return { ok: false, problem: account };
  if (subject === "") return { ok: false, problem: "noSubject" };
  if (!receivers.every(({ address }) => isKnownCorrespondent(store, account.id, address))) {
    return { ok: false, problem: "unknownRecipient" };
  }
  const to = receivers.map(({ address }) => address).join(", ");
  const toJson = describeRecipients(receivers, "b");
  const same = listWaitingMessages(store, connectionId, { accountId: account.id }).find(
    (message) => message.subject === subject && message.text === text && message.toJson === toJson,
  );
  const id =
    same?.id ??
    insertAgentDraft(store, {
      connectionId,
      accountId: account.id,
      accountAddress: account.address,
      subject,
      text,
      receiver: first.address,
      toJson,
    });
  return { ok: true, id, accountId: account.id, to, subject };
}

/**
 * Leaves a new message waiting for the person, on behalf of a connection. It never goes out by
 * itself, also not for a connection that may send answers.
 */
export function createAgentMessageDraft(
  store: StoreDb,
  request: MessageRequest,
): DraftMessageOutcome {
  const { accountIds, accountId } = request;
  const wantedIds = accountIds.filter((id) => (accountId ?? id) === id);
  const chat = findChatOf(store, wantedIds, request.to);
  return chat === undefined
    ? createMailMessageDraft(store, request)
    : createChatMessageDraft(store, request, chat);
}
