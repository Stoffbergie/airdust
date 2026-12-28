// @effect-diagnostics nodeBuiltinImport:off globalDate:off cryptoRandomUUID:off
import * as NodeCrypto from "node:crypto";

import type { AnsweredMessage, WrittenText } from "@airdust/contracts";
import { readPlainText } from "@airdust/shared/writtenText";

import { requireSlackLength } from "../adapters/slack/slackWritten.ts";
import { isTeamsPicture } from "../adapters/teams/teamsPictures.ts";
import { requireWhatsAppLength } from "../adapters/whatsapp/whatsappWritten.ts";
import { readUploadedFiles } from "../outbox/chatOutboxReconcile.ts";
import { type OutgoingFile, parseOutgoingFiles } from "../outbox/outgoingFiles.ts";
import { type MessageText, readWritten } from "../outbox/writtenContent.ts";
import { describeAnswered, quoteStoredMessage } from "./chatQuotes.ts";
import { findChatThreadRoot } from "./chatThreadRoot.ts";
import { returnToDraft } from "./draftApprovals.ts";
import type { MeetingAskDetails } from "./MeetingAskQuery.ts";
import { parseJsonSafe, sqlAll, sqlGet } from "./queryRows.ts";
import {
  loadChatContainer,
  persistChatAttachments,
  persistStagedChatItem,
} from "./queuedChatMessage.ts";
import { findQueuedChatMessage, unwrapQueuedChatOutcome } from "./queuedChatSend.ts";
import type { StoreDb } from "./StoreDb.ts";

export {
  deleteLocalCalendarEvent,
  setCalendarRsvp,
  upsertLocalCalendarEvent,
} from "./CalendarMutations.ts";

function assertChatParentOwned(
  store: StoreDb,
  channelId: string,
  accountId: string,
  parentId?: string,
): void {
  if (
    parentId !== undefined &&
    findChatThreadRoot(store, { channelId, accountId, parentId }) === undefined
  ) {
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

function listSentFileIds(store: StoreDb, sendId: string | undefined): ReadonlySet<string> {
  if (sendId === undefined) return new Set();
  const rows = sqlAll<{ readonly fileId: string }>(
    store.db,
    `SELECT json_extract(att.value, '$.id') AS fileId
     FROM outbox o, json_each(o.payload_json, '$.attachments') att
     WHERE json_extract(o.payload_json, '$.sendId') = ?
       AND json_extract(o.payload_json, '$.sendIdDetached') IS NOT 1
       AND o.state IN ('confirmed', 'dispatching', 'uncertain')
       AND o.kind IN ('chat_message', 'chat_thread_reply')`,
    sendId,
  );
  return new Set(rows.map((row) => row.fileId));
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

function validateChatFiles(source: string, files: ReadonlyArray<OutgoingFile>): void {
  const empty = files.find((file) => file.sizeBytes === 0);
  if (empty !== undefined) throw new Error(`${empty.name} is empty`);
  if (source === "teams" && !files.every(isTeamsPicture)) {
    throw new Error("Teams keeps files in SharePoint, so only pictures can be sent from here");
  }
}

/** Refuses an answer that could not go out with the message it answers. */
function assertCanAnswer(store: StoreDb, source: string, options: StageChatMessageOptions): void {
  const { answersId, channelId, body } = options;
  if (answersId === undefined) return;
  const quote = quoteStoredMessage(store.db, answersId, channelId);
  if (source !== "whatsapp" || quote === undefined) {
    throw new Error("The message you answer is no longer there");
  }
  if (body.trim().length === 0) throw new Error("Write something to go with your reply");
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
  const staged = store.stageOutboxAction({
    opId: itemId,
    accountId: ch.account_id,
    accountAddress: senderAddress,
    kind: options.parentId !== undefined ? "chat_thread_reply" : "chat_message",
    summary: `Post to ${ch.name}`,
    payload: { itemId, ...options, attachments },
  });
  return { itemId, outboxId: staged.id, state: staged.state };
}

/** Stages a chat message or thread reply atomically with parent ownership validation. */
export function stageChatMessage(
  store: StoreDb,
  options: StageChatMessageOptions,
): { readonly itemId: string; readonly outboxId: string; readonly state: string } {
  const { beforeStage, verifyAttachments, ...payloadBase } = options;
  const ch = loadChatContainer(store, options.channelId);
  assertChatParentOwned(store, options.channelId, ch.account_id, options.parentId);
  if (ch.source === "whatsapp" && options.parentId !== undefined) {
    throw new Error("WhatsApp has no threads. Write in the chat instead.");
  }
  assertCanAnswer(store, ch.source, options);
  if (ch.source === "slack" && options.written !== undefined) requireSlackLength(options.written);
  if (ch.source === "whatsapp") {
    requireWhatsAppLength(options.written ?? readPlainText(options.body));
  }

  const message = store.transaction(() => {
    const queued =
      options.sendId &&
      findQueuedChatMessage(store, options.sendId, options, cancelStagedChatMessage);
    if (queued) return queued;
    const sentIds = listSentFileIds(store, options.sendId);
    const attachments = verifyAttachments
      ? verifyAttachments(sentIds)
      : (options.attachments ?? []).filter((file) => !sentIds.has(file.id));
    if (payloadBase.body.trim().length === 0 && attachments.length === 0) {
      const prior = options.sendId ? findSentChatBySendId(store, options.sendId) : undefined;
      if (prior !== undefined) return prior;
      throw new Error("Message is empty");
    }
    validateChatFiles(ch.source, attachments);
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
             AND (state = 'uncertain' OR payload_json ->> '$.mayHaveBeenSent' = 1)
           THEN json_set(payload_json, '$.heldAs', 'uncertain') ELSE payload_json END
       WHERE id = ? AND state IN ('pending_undo', 'staged_no_send', 'failed', 'uncertain')`,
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
  options: { readonly outboxId: string; readonly onlyPendingUndo?: boolean | undefined },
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
    if (options.onlyPendingUndo === true && outbox.state !== "pending_undo") {
      return outbox.state === "uncertain"
        ? readCancelledPayload(store, payload, true).result
        : { cancelled: false };
    }
    const isUncertainRetry = outbox.state === "pending_undo" && payload["mayHaveBeenSent"] === 1;
    const { itemId, result } = readCancelledPayload(store, payload, isUncertainRetry);
    const ok = isUncertainRetry
      ? revertUncertainRetry(store, options.outboxId, payload, itemId)
      : cancelOutboxChatRow(store, options.outboxId, itemId);
    if (!ok) return { cancelled: false };
    return { ...result, reopenedDraftInboxId: returnToDraft(store, payload) };
  });
}
