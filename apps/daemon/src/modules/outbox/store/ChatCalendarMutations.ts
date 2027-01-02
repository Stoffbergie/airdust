// @effect-diagnostics nodeBuiltinImport:off globalDate:off cryptoRandomUUID:off
import * as NodeCrypto from "node:crypto";

import type { AnsweredMessage, WrittenText } from "@airdust/contracts";

import { parseJsonSafe, sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { returnToDraft } from "../../agents/store/drafts/draftApprovals.ts";
import type { MeetingAskDetails } from "../../calendar/store/MeetingAskQuery.ts";
import { canQuoteAnswered } from "../../chat/quotableAnswers.ts";
import { describeAnswered } from "../../chat/store/messages/chatQuotes.ts";
import {
  assertCanAnswer,
  refuse,
  validateChatFiles,
} from "../../chat/store/messages/chatSendChecks.ts";
import { findChatThreadRoot } from "../../chat/store/messages/chatThreadRoot.ts";
import { chooseQuote, isThreadedByQuotes } from "../../chat/store/messages/quotedThreads.ts";
import { requireChatLength } from "../chat/chatLength.ts";
import { readUploadedFiles } from "../chat/chatOutboxReconcile.ts";
import { holdPartsBehind } from "../chat/partsBehind.ts";
import { type OutgoingFile, parseOutgoingFiles } from "../outgoingFiles.ts";
import { type MessageText, readWritten } from "../writtenContent.ts";
import {
  loadChatContainer,
  persistChatAttachments,
  persistStagedChatItem,
} from "./queuedChatMessage.ts";
import {
  findQueuedChatMessage,
  listSentFileIds,
  unwrapQueuedChatOutcome,
} from "./queuedChatSend.ts";

export {
  deleteLocalCalendarEvent,
  setCalendarRsvp,
  upsertLocalCalendarEvent,
} from "../../calendar/store/CalendarMutations.ts";

/**
 * Refuses a reply in a thread of another conversation. One in a Teams chat is taken although its
 * thread is gone, as it waits for the person once it is sent.
 */
function assertChatParentOwned(
  store: StoreDb,
  channelId: string,
  accountId: string,
  parentId?: string,
): void {
  if (parentId === undefined) return;
  const isOfTeamsChat =
    parentId.startsWith(`teams-msg:${channelId}:`) && isThreadedByQuotes(store.db, channelId);
  if (isOfTeamsChat) return;
  if (findChatThreadRoot(store, { channelId, accountId, parentId }) === undefined) {
    throw new Error("Thread parent does not belong to the selected channel and account");
  }
}

interface MessageToSend extends MessageText {
  readonly attachments?: ReadonlyArray<OutgoingFile> | undefined;
}

interface StageChatMessageOptions extends MessageToSend {
  readonly sendId?: string | undefined;
  readonly channelId: string;
  readonly parentId?: string | undefined;
  /** The message it answers, for an app that quotes that one instead of starting a thread. */
  readonly answersId?: string | undefined;
  /** The message it was to answer, when its app cannot quote that one. */
  readonly askedAnswersId?: string | undefined;
  readonly isShared?: boolean | undefined;
  readonly keepSeparate?: boolean | undefined;
  readonly meetingAsk?: MeetingAskDetails | undefined;
  /** The draft of an agent this was, and where that waited. */
  readonly draftId?: string | undefined;
  readonly inboxId?: string | undefined;
  /** The message that draft answers. */
  readonly answeredItemId?: string | undefined;
  /** 1 when that agent sends it, and nobody looked at it. */
  readonly sentByAgent?: 1 | undefined;
  readonly beforeStage?: (() => void) | undefined;
  readonly verifyAttachments?: ((sentIds: ReadonlySet<string>) => Array<OutgoingFile>) | undefined;
}

function findSentChatBySendId(
  store: StoreDb,
  sendId: string,
): { readonly itemId: string; readonly outboxId: string; readonly state: string } | undefined {
  return sqlGet<{ readonly itemId: string; readonly outboxId: string; readonly state: string }>(
    store.db,
    `SELECT op_id AS itemId, id AS outboxId, state FROM outbox
     WHERE json_extract(payload_json, '$.sendId') = ?
       AND json_extract(payload_json, '$.sendIdDetached') IS NOT 1
       AND state IN ('confirmed', 'dispatching', 'uncertain')
       AND kind IN ('chat_message', 'chat_thread_reply')
     ORDER BY rowid DESC LIMIT 1`,
    sendId,
  );
}

function writeNewStagedChat(
  store: StoreDb,
  ch: ReturnType<typeof loadChatContainer>,
  options: Omit<StageChatMessageOptions, "beforeStage" | "verifyAttachments">,
  attachments: ReadonlyArray<OutgoingFile>,
): { readonly itemId: string; readonly outboxId: string; readonly state: string } {
  const now = Date.now();
  const itemId = `msg-local-${NodeCrypto.randomUUID().slice(0, 8)}`;
  const threadId = options.parentId ?? options.channelId;
  const senderAddress = ch.address ?? ch.name;
  const quotesId = chooseQuote(store.db, options);
  persistStagedChatItem(store, {
    itemId,
    accountId: ch.account_id,
    source: ch.source,
    channelId: options.channelId,
    channelName: ch.name,
    parentId: options.parentId,
    answersId: options.answersId,
    text: options,
    senderAddress,
    willSend: store.allowSend,
    now,
  });
  persistChatAttachments(store, {
    files: attachments,
    accountId: ch.account_id,
    source: ch.source,
    itemId,
    threadId,
    channelId: options.channelId,
    now,
  });
  const givenFiles = options.attachments ?? [];
  const allFileIds = givenFiles.map(({ id }) => id).join(",");
  const staged = store.stageOutboxAction({
    opId: itemId,
    accountId: ch.account_id,
    accountAddress: senderAddress,
    kind: options.parentId !== undefined ? "chat_thread_reply" : "chat_message",
    summary: `Post to ${ch.name}`,
    payload: {
      itemId,
      ...options,
      attachments,
      ...(quotesId !== undefined && { quotesId }),
      ...(attachments.length < givenFiles.length && { allFileIds }),
    },
  });
  return { itemId, outboxId: staged.id, state: staged.state };
}

/**
 * Stages a chat message or thread reply atomically with parent ownership validation. An answer to
 * what its app cannot quote becomes a message like any other.
 */
export function stageChatMessage(
  store: StoreDb,
  request: StageChatMessageOptions,
): { readonly itemId: string; readonly outboxId: string; readonly state: string } {
  const ch = loadChatContainer(store, request.channelId);
  assertChatParentOwned(store, request.channelId, ch.account_id, request.parentId);
  const options = canQuoteAnswered(store, request)
    ? request
    : {
        ...request,
        parentId: undefined,
        answersId: undefined,
        askedAnswersId: request.answersId,
      };
  const { beforeStage, verifyAttachments, ...payloadBase } = options;
  assertCanAnswer(store, ch.source, options);
  requireChatLength(ch.account_id, options);

  const message = store.transaction(() => {
    const queued =
      options.sendId &&
      findQueuedChatMessage(store, options.sendId, request, cancelStagedChatMessage);
    if (queued) return queued;
    const sentIds = listSentFileIds(store, options.sendId);
    const attachments = verifyAttachments
      ? verifyAttachments(sentIds)
      : (options.attachments ?? []).filter((file) => !sentIds.has(file.id));
    if (payloadBase.body.trim().length === 0 && attachments.length === 0) {
      const prior = options.sendId ? findSentChatBySendId(store, options.sendId) : undefined;
      if (prior !== undefined) return prior;
      refuse("Message is empty");
    }
    validateChatFiles(attachments);
    beforeStage?.();
    return writeNewStagedChat(store, ch, payloadBase, attachments);
  });
  return unwrapQueuedChatOutcome(message);
}

function hasUncertainUploadedFiles(state: string, payload: Record<string, unknown>): boolean {
  const mayHaveBeenSent =
    state === "uncertain" ||
    payload["mayHaveBeenSent"] === 1 ||
    payload["mayHaveBeenSent"] === true;
  return mayHaveBeenSent && readUploadedFiles(payload).length > 0;
}

function readAnswered(store: StoreDb, { answersId, channelId }: Record<string, unknown>) {
  if (typeof answersId !== "string" || typeof channelId !== "string") return undefined;
  return describeAnswered(store.db, answersId, channelId);
}

function readCancelledPayload(
  store: StoreDb,
  payload: Record<string, unknown>,
  isUncertainRetry: boolean,
) {
  const body = typeof payload["body"] === "string" ? payload["body"] : undefined;
  const written = readWritten(payload["written"]);
  const attachments = parseOutgoingFiles(payload["attachments"]);
  const isShared = payload["isShared"] === true ? true : undefined;
  const keepSeparate = payload["keepSeparate"] === true ? true : undefined;
  const answered = readAnswered(store, payload);
  return {
    itemId: typeof payload["itemId"] === "string" ? payload["itemId"] : "",
    result: {
      cancelled: true as const,
      body,
      ...(written !== undefined && { written }),
      ...(attachments.length > 0 && { attachments }),
      ...(isShared !== undefined && { isShared }),
      ...(keepSeparate !== undefined && { keepSeparate }),
      ...(answered !== undefined && { answered }),
      ...(isUncertainRetry && { keptUncertain: true }),
    },
  };
}

function revertUncertainRetry(
  store: StoreDb,
  outboxId: string,
  payload: Record<string, unknown>,
  itemId: string,
): boolean {
  const originalCreatedAt =
    typeof payload["originalCreatedAt"] === "number" ? payload["originalCreatedAt"] : null;
  const reverted = store.db
    .prepare(
      `UPDATE outbox SET state = 'uncertain', created_at = COALESCE(?, created_at), updated_at = ?
       WHERE id = ? AND state = 'pending_undo'`,
    )
    .run(originalCreatedAt, Date.now(), outboxId);
  if (Number(reverted.changes) === 0) return false;
  if (originalCreatedAt !== null && itemId.startsWith("msg-local-")) {
    store.db.prepare(`UPDATE items SET created_at = ? WHERE id = ?`).run(originalCreatedAt, itemId);
  }
  store.bumpRevision();
  return true;
}

/** Cancels a chat message. That of a draft stays marked when it may have been sent. */
function cancelOutboxChatRow(store: StoreDb, outboxId: string, itemId: string): boolean {
  const cancelled = store.db
    .prepare(
      `UPDATE outbox SET state = 'cancelled', updated_at = ?,
         payload_json = CASE
           WHEN payload_json ->> '$.draftId' IS NOT NULL
             AND payload_json ->> '$.mayHaveBeenSent' = 1
           THEN json_set(payload_json, '$.heldAs', 'uncertain') ELSE payload_json END
       WHERE id = ? AND state IN ('pending_undo', 'staged_no_send', 'failed')`,
    )
    .run(Date.now(), outboxId);
  if (Number(cancelled.changes) === 0) return false;
  store.bumpRevision();
  if (itemId.startsWith("msg-local-") && store.deleteItem(itemId)) store.bumpRevision();
  return true;
}

/**
 * Takes back a chat message that was not delivered, and returns what was written. The text of one
 * that came from a draft waits in the inbox as that again, unless it may have been sent.
 */
export function cancelStagedChatMessage(
  store: StoreDb,
  options: { readonly outboxId: string },
): {
  readonly cancelled: boolean;
  readonly mayHaveBeenSent?: boolean | undefined;
  readonly body?: string | undefined;
  readonly written?: WrittenText | undefined;
  readonly attachments?: ReadonlyArray<OutgoingFile> | undefined;
  readonly isShared?: boolean | undefined;
  readonly keepSeparate?: boolean | undefined;
  readonly answered?: AnsweredMessage | undefined;
  readonly keptUncertain?: boolean | undefined;
  readonly reopenedDraftInboxId?: string | undefined;
} {
  return store.transaction(() => {
    const outbox = sqlGet<{
      readonly state: string;
      readonly payload_json: string;
      readonly kind: string;
    }>(store.db, `SELECT state, payload_json, kind FROM outbox WHERE id = ?`, options.outboxId);
    const isChat = outbox?.kind === "chat_message" || outbox?.kind === "chat_thread_reply";
    if (outbox === undefined || !isChat) return { cancelled: false };
    const payload = parseJsonSafe<Record<string, unknown>>(outbox.payload_json, {});
    if (hasUncertainUploadedFiles(outbox.state, payload)) {
      return { cancelled: false, mayHaveBeenSent: true };
    }
    const isUncertainRetry = outbox.state === "pending_undo" && payload["mayHaveBeenSent"] === 1;
    const { itemId, result } = readCancelledPayload(store, payload, isUncertainRetry);
    const ok = isUncertainRetry
      ? revertUncertainRetry(store, options.outboxId, payload, itemId)
      : cancelOutboxChatRow(store, options.outboxId, itemId);
    if (!ok) return { cancelled: false };
    if (!isUncertainRetry) holdPartsBehind(store, options.outboxId);
    return { ...result, reopenedDraftInboxId: returnToDraft(store, payload) };
  });
}
