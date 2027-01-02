// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeUtil from "node:util";

import { type MailAddress, requireMailAddresses } from "@airdust/shared/mail/mailAddresses";

import { parseJsonSafe, sqlAll, sqlGet } from "../../../../store/queryRows.ts";
import type { StoreDb } from "../../../../store/StoreDb.ts";
import { type AllowedChat, findChatOf } from "../../../chat/store/list/chatToAnswer.ts";
import { isChatWithSelf } from "../../../chat/store/list/chatWithSelf.ts";
import { validateChatFiles } from "../../../chat/store/messages/chatSendChecks.ts";
import {
  describeContents,
  type OutgoingFile,
  parseOutgoingFiles,
} from "../../../outbox/outgoingFiles.ts";
import { isTooLong } from "./AgentChatDraft.ts";
import { type AgentText, insertAgentDraft } from "./agentDraftRow.ts";
import { nameMentions, refuseMentions } from "./agentMentions.ts";
import { describeRecipients } from "./AgentReplyDraft.ts";
import { showHeldDraft } from "./heldDraft.ts";

/** A message of its own that a connection wants to write, so not an answer. */
export interface MessageRequest extends AgentText {
  readonly connectionId: string;
  /** Which of the chats that share the connection writes, when it says so. */
  readonly session: string | undefined;
  /** The accounts the connection reads, and those of them it may write drafts in. */
  readonly accountIds: ReadonlyArray<string>;
  readonly allowedIds: ReadonlyArray<string>;
  /** Mail addresses, or the id of a chat or of something in it. */
  readonly to: string;
  readonly subject: string;
  readonly accountId?: string | undefined;
  /** Whether it goes out without being looked at. */
  readonly isSentUnseen?: boolean | undefined;
}

/** A message that now waits for the person, or why there is none. */
export type DraftMessageOutcome =
  | {
      readonly ok: true;
      readonly id: string;
      readonly accountId: string;
      readonly to: string;
      readonly subject: string;
      /** What it says, with the names of the people it names. */
      readonly text: string;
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
        | "answerGoingOut"
        | "alreadySent"
        | "noSubject"
        | "subjectInChat"
        | "tooLong";
    };

const DAY_MS = 24 * 60 * 60_000;

interface WaitingMessage {
  readonly id: string;
  readonly subject: string;
  readonly text: string;
  readonly writtenJson: string | null;
  readonly filesJson: string;
  readonly toJson: string;
}

/**
 * Lists the new messages that wait, in one chat or by mail: those of the same chat of an assistant,
 * or of its whole connection for what goes out without the person.
 */
function listWaitingMessages(
  { db }: StoreDb,
  { connectionId, session, isSentUnseen }: MessageRequest,
  { accountId, chatId }: { readonly accountId: string; readonly chatId?: string | undefined },
): ReadonlyArray<WaitingMessage> {
  return sqlAll<WaitingMessage>(
    db,
    `SELECT d.inbox_id AS id, d.subject, d.closing_text AS text,
            d.closing_written_json AS writtenJson, d.attachments_json AS filesJson,
            d.to_json AS toJson
     FROM drafts d JOIN inbox_items i ON i.id = d.inbox_id
     WHERE d.agent_id = ? AND (? OR d.agent_session IS ?) AND d.account_id = ? AND d.channel_id IS ?
       AND d.reply_json IS NULL AND d.state = 'pending_review'
       AND i.state IN ('open', 'snoozed', 'held')`,
    connectionId,
    Number(isSentUnseen === true),
    session ?? null,
    accountId,
    chatId ?? null,
  );
}

function hasSameFiles(filesJson: string, files: ReadonlyArray<OutgoingFile>): boolean {
  const stored = parseOutgoingFiles(parseJsonSafe(filesJson, []));
  return describeContents(stored) === describeContents(files);
}

/** Whether a message that waits says the same as a new one, to the same people, with the same files. */
function saysTheSame(waiting: WaitingMessage, { text, written, files = [] }: AgentText): boolean {
  const waitingWritten = parseJsonSafe<unknown>(waiting.writtenJson, null);
  const newWritten = parseJsonSafe<unknown>(JSON.stringify(written ?? null), null);
  const hasSameWords =
    waiting.text === text && NodeUtil.isDeepStrictEqual(waitingWritten, newWritten);
  return hasSameWords && hasSameFiles(waiting.filesJson, files);
}

/** Names who a mail goes to, the same for another order or another spelling of an address. */
function nameReceivers(toJson: string): string {
  const receivers = parseJsonSafe<ReadonlyArray<{ readonly email: string }>>(toJson, []);
  return receivers
    .map(({ email }) => email.toLowerCase())
    .sort()
    .join(" ");
}

/**
 * Whether a connection queued just this by itself in the last day. One that lost the answer tries
 * again, and the second one would go out too. It looks at what was queued and not at the draft, so
 * what the person stopped, threw away or rewrote counts as well.
 */
function hasQueuedSame(
  store: StoreDb,
  { connectionId, text, files = [] }: MessageRequest,
  message: {
    readonly accountId: string;
    readonly chatId?: string | undefined;
    readonly subject: string;
    readonly toJson: string;
  },
): boolean {
  const { accountId, chatId, subject, toJson } = message;
  if (chatId !== undefined && isChatWithSelf(store, chatId)) return false;
  const queued = sqlAll<{ readonly toJson: string; readonly filesJson: string }>(
    store.db,
    `SELECT coalesce(o.payload_json ->> '$.toJson', '[]') AS toJson,
            coalesce(o.payload_json ->> '$.attachmentsJson',
              iif(o.payload_json ->> '$.allFileIds' IS NULL, o.payload_json ->> '$.attachments', NULL),
              d.attachments_json) AS filesJson
     FROM outbox o JOIN drafts d ON d.id = o.payload_json ->> '$.draftId'
     WHERE d.agent_id = ? AND d.account_id = ? AND d.channel_id IS ? AND d.reply_json IS NULL
       AND (d.channel_id IS NOT NULL OR coalesce(o.payload_json ->> '$.subject', d.subject) = ?)
       AND coalesce(o.payload_json ->> '$.firstText.body', o.payload_json ->> '$.closingText',
                    o.payload_json ->> '$.body') = ?
       AND o.created_at > ?`,
    connectionId,
    accountId,
    chatId ?? null,
    subject,
    text,
    Date.now() - DAY_MS,
  );
  return queued.some(
    (message) =>
      nameReceivers(message.toJson) === nameReceivers(toJson) &&
      hasSameFiles(message.filesJson, files),
  );
}

/**
 * Whether an answer of a connection in this chat still waits its minute. A message after it would
 * count as another answer, and the first would not go out.
 */
function isAnswerGoingOut(store: StoreDb, connectionId: string, chatId: string): boolean {
  if (isChatWithSelf(store, chatId)) return false;
  const answer = sqlGet(
    store.db,
    `SELECT 1 FROM outbox o JOIN drafts d ON d.id = o.payload_json ->> '$.draftId'
     WHERE d.agent_id = ? AND d.channel_id = ? AND d.reply_json IS NOT NULL
       AND o.state = 'pending_undo' AND o.payload_json ->> '$.sentByAgent' = 1
       AND (o.payload_json ->> '$.parentId' IS NULL OR o.payload_json ->> '$.answersId' IS NOT NULL)
       AND o.payload_json ->> '$.reaction' IS NULL`,
    connectionId,
    chatId,
  );
  return answer !== undefined;
}

function createChatMessageDraft(
  store: StoreDb,
  given: MessageRequest,
  chat: AllowedChat,
): DraftMessageOutcome {
  const { id: channelId, accountId, accountAddress, name, source } = chat;
  if (!given.allowedIds.includes(accountId)) return { ok: false, problem: "notAllowedHere" };
  if (given.subject !== "") return { ok: false, problem: "subjectInChat" };
  const request = { ...given, ...nameMentions(store, channelId, given) };
  const { connectionId, text } = request;
  if (isTooLong(accountId, request)) return { ok: false, problem: "tooLong" };
  validateChatFiles(request.files ?? []);
  const subject = `Message in ${name}`;
  const waiting = listWaitingMessages(store, request, { accountId, chatId: channelId });
  const same = waiting.find((message) => saysTheSame(message, request));
  if (same !== undefined && request.isSentUnseen !== true) {
    showHeldDraft(store, same.id);
    return { ok: true, id: same.id, accountId, to: name, subject, channelId, text };
  }
  if (waiting.length > 0) return { ok: false, problem: "alreadyWaiting" };
  if (request.isSentUnseen === true) {
    const message = { accountId, chatId: channelId, subject, toJson: "[]" };
    if (hasQueuedSame(store, request, message)) return { ok: false, problem: "alreadySent" };
    if (isAnswerGoingOut(store, connectionId, channelId)) {
      return { ok: false, problem: "answerGoingOut" };
    }
  }
  const id = insertAgentDraft(store, {
    connectionId,
    session: request.session,
    accountId,
    accountAddress,
    subject,
    text,
    written: request.written,
    files: request.files,
    isHeld: request.isHeld,
    receiver: name,
    toJson: "[]",
    chat: { id: channelId, name, source },
  });
  return { ok: true, id, accountId, to: name, subject, channelId, text };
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
  refuseMentions(request);
  const to = receivers.map(({ address }) => address).join(", ");
  const toJson = describeRecipients(receivers, "b");
  const same = listWaitingMessages(store, request, { accountId: account.id }).find(
    (message) =>
      message.subject === subject &&
      message.text === text &&
      nameReceivers(message.toJson) === nameReceivers(toJson),
  );
  if (same !== undefined && (request.isSentUnseen === true || !saysTheSame(same, request))) {
    return { ok: false, problem: "alreadyWaiting" };
  }
  if (request.isSentUnseen === true) {
    const message = { accountId: account.id, subject, toJson };
    if (hasQueuedSame(store, request, message)) return { ok: false, problem: "alreadySent" };
  }
  if (same !== undefined) showHeldDraft(store, same.id);
  const id =
    same?.id ??
    insertAgentDraft(store, {
      connectionId,
      session: request.session,
      accountId: account.id,
      accountAddress: account.address,
      subject,
      text,
      written: request.written,
      files: request.files,
      isHeld: request.isHeld,
      receiver: first.address,
      toJson,
    });
  return { ok: true, id, accountId: account.id, to, subject, text };
}

/** Leaves a new message waiting for the person, on behalf of a connection. */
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
