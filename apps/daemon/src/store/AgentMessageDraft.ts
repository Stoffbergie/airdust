import { type MailAddress, requireMailAddresses } from "@airdust/shared/mailAddresses";

import { isKnownCorrespondent } from "../outbox/agentSendPolicy.ts";
import { isTooLong } from "./AgentChatDraft.ts";
import { insertAgentDraft } from "./agentDraftRow.ts";
import { describeRecipients } from "./AgentReplyDraft.ts";
import { isAlreadyWaiting } from "./agentReplyRequest.ts";
import { type AllowedChat, findChat } from "./chatToAnswer.ts";
import { sqlAll } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

/** A message of its own that a connection wants to write, so not an answer. */
export interface MessageRequest {
  readonly connectionId: string;
  /** The accounts the connection reads, and those of them it may write drafts in. */
  readonly accountIds: ReadonlyArray<string>;
  readonly allowedIds: ReadonlyArray<string>;
  /** Mail addresses, or the id of a chat. */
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
  if (isAlreadyWaiting(store, connectionId, { accountId, threadId: channelId })) {
    return { ok: false, problem: "alreadyWaiting" };
  }
  const subject = `Message in ${name}`;
  const id = insertAgentDraft(store, {
    connectionId,
    accountId,
    accountAddress,
    subject,
    text,
    receiver: name,
    toJson: "[]",
    replyJson: JSON.stringify({ threadId: channelId }),
    chat: { id: channelId, name, source },
  });
  return { ok: true, id, accountId, to: name, subject };
}

function readReceivers(to: string): ReadonlyArray<MailAddress> {
  try {
    return requireMailAddresses(to);
  } catch {
    return [];
  }
}

function createMailMessageDraft(store: StoreDb, request: MessageRequest): DraftMessageOutcome {
  const { connectionId, allowedIds, accountId, subject, text } = request;
  const receivers = readReceivers(request.to);
  const [first] = receivers;
  if (first === undefined) return { ok: false, problem: "notFound" };
  const [account, ...others] = sqlAll<{ readonly id: string; readonly address: string }>(
    store.db,
    `SELECT id, address FROM accounts
     WHERE id IN (SELECT value FROM json_each(?)) AND id = coalesce(?, id)
       AND source = 'mail' AND enabled = 1 AND address != ''`,
    JSON.stringify(allowedIds),
    accountId ?? null,
  );
  if (account === undefined) return { ok: false, problem: "notAllowedHere" };
  if (others.length > 0) return { ok: false, problem: "whichAccount" };
  if (subject === "") return { ok: false, problem: "noSubject" };
  if (!receivers.every(({ address }) => isKnownCorrespondent(store, account.id, address))) {
    return { ok: false, problem: "unknownRecipient" };
  }
  const id = insertAgentDraft(store, {
    connectionId,
    accountId: account.id,
    accountAddress: account.address,
    subject,
    text,
    receiver: first.name || first.address,
    toJson: describeRecipients(receivers, "b"),
  });
  const to = receivers.map(({ address }) => address).join(", ");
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
  const chat = findChat(store, wantedIds, request.to);
  return chat === undefined
    ? createMailMessageDraft(store, request)
    : createChatMessageDraft(store, request, chat);
}
