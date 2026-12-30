// @effect-diagnostics globalDate:off
import type { WrittenText } from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/knownFailure";
import { listPictureIds, readPlainText } from "@airdust/shared/writtenText";

import { requireSlackLength } from "../adapters/slack/slackWritten.ts";
import { requireWhatsAppLength } from "../adapters/whatsapp/whatsappWritten.ts";
import { returnToDraft } from "../store/draftApprovals.ts";
import { heldStateSql } from "../store/heldState.ts";
import { parseJsonSafe, sqlGet } from "../store/queryRows.ts";
import { hideQueuedChatMessage, showQueuedChatMessage } from "../store/queuedChatMessage.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { readQueuedReaction, sendHeldReaction } from "./agentReaction.ts";
import { rememberWhatIsAnswered } from "./answeredMeanwhile.ts";
import { sendHeldChat } from "./heldChat.ts";
import { type SentCopyCheck, sendHeldMail } from "./heldMail.ts";
import { type OutgoingFile, parseOutgoingFiles } from "./outgoingFiles.ts";
import { isMail } from "./waitingMail.ts";
import { LOOKING_FOR_ANSWERS } from "./waitReasons.ts";
import { type MessageText, readWritten } from "./writtenContent.ts";

const CHAT_KINDS = new Set(["chat_message", "chat_thread_reply"]);

interface QueuedRow {
  readonly account_id: string;
  readonly kind: string;
  readonly state: string;
  readonly provider_ref: string | null;
  readonly payload: Record<string, unknown>;
}

function readRow(store: StoreDb, outboxId: string): QueuedRow {
  const row = sqlGet<Omit<QueuedRow, "payload"> & { readonly payload_json: string }>(
    store.db,
    `SELECT account_id, kind, state, provider_ref, payload_json FROM outbox WHERE id = ?`,
    outboxId,
  );
  if (row === undefined) throw new KnownFailure("This message is no longer in Airdust");
  return { ...row, payload: parseJsonSafe<Record<string, unknown>>(row.payload_json, {}) };
}

/** Refuses a text that is too long for the app it goes to. */
function requireChatLength(accountId: string, { body, written }: MessageText): void {
  if (accountId.startsWith("slack:") && written !== undefined) requireSlackLength(written);
  if (accountId.startsWith("whatsapp:")) requireWhatsAppLength(written ?? readPlainText(body));
}

/**
 * Sorts the files of a message after its text changed. A picture taken out of the text does not go
 * out, and stays with the message for when it is put back. What was uploaded with it is dropped.
 */
function sortFiles(payload: Record<string, unknown>, written: WrittenText) {
  const attached = parseOutgoingFiles(payload["attachments"]);
  const takenOut = parseOutgoingFiles(payload["takenOutFiles"]);
  const placedBefore = listPictureIds(readWritten(payload["written"]) ?? []);
  const pictureIds = new Set([...placedBefore, ...takenOut.map(({ id }) => id)]);
  const placedIds = new Set(listPictureIds(written));
  const isTakenOut = ({ id }: OutgoingFile) => pictureIds.has(id) && !placedIds.has(id);
  const files = [...attached, ...takenOut];
  const attachments = files.filter((file) => !isTakenOut(file));
  const hasChanged = attachments.length !== attached.length || attached.some(isTakenOut);
  return {
    attachments,
    takenOutFiles: files.filter(isTakenOut),
    ...(hasChanged && { uploadedFileIds: null }),
  };
}

/**
 * Changes the text of a message that has not gone out, in its place in the outbox. One that may
 * have gone out is refused, because two versions of it could arrive. So is one that came from a
 * draft, because stopping it brings back the draft as it was. The text it was sent with is kept, to
 * know it by when the app sends that again.
 */
export function changeOutboxText(store: StoreDb, outboxId: string, { body, written }: MessageText) {
  return store.transaction(() => {
    const { kind, account_id: accountId, payload } = readRow(store, outboxId);
    const isChat = CHAT_KINDS.has(kind);
    const files = isChat && written !== undefined ? sortFiles(payload, written) : undefined;
    const attachments = files?.attachments ?? parseOutgoingFiles(payload["attachments"]);
    const hasFiles =
      attachments.length > 0 ||
      (Array.isArray(payload["attachmentNames"]) && payload["attachmentNames"].length > 0);
    if (isChat && body.trim().length === 0 && !hasFiles)
      throw new KnownFailure("Write something first");
    requireChatLength(accountId, { body, written });
    const change = { body, written: written ?? null, ...files };
    const changed = store.db
      .prepare(
        `UPDATE outbox SET updated_at = ?,
           payload_json = json_patch(
             json_insert(payload_json, '$.firstText', json_object(
               'body', json_extract(payload_json, '$.body'),
               'written', json_extract(payload_json, '$.written'),
               'fileIds', (SELECT group_concat(value ->> '$.id')
                 FROM json_each(payload_json, '$.attachments')))),
             ?)
         WHERE id = ? AND state IN ('pending_undo', 'staged_no_send', 'failed')
           AND kind IN ('mail_new', 'mail_reply', 'chat_message', 'chat_thread_reply')
           AND json_extract(payload_json, '$.draftId') IS NULL
           AND json_extract(payload_json, '$.mayHaveBeenSent') IS NOT 1`,
      )
      .run(Date.now(), JSON.stringify(change), outboxId);
    if (changed.changes === 0) throw new KnownFailure("This message can no longer be changed");
    if (isChat) showQueuedChatMessage(store, outboxId);
    store.bumpRevision();
    return { ok: true } as const;
  });
}

/**
 * Takes a message out of the outbox. It is kept, so that it can be brought back. A reply is looked
 * at again then, because its conversation goes on meanwhile. One that came from a draft is that
 * draft again.
 */
export function discardOutboxItem(store: StoreDb, outboxId: string) {
  return store.transaction(() => {
    const { kind, payload } = readRow(store, outboxId);
    rememberWhatIsAnswered(store, { outboxId });
    const discarded = store.db
      .prepare(
        `UPDATE outbox SET state = 'cancelled', updated_at = ?,
           payload_json = json_set(payload_json, '$.heldAs',
             CASE WHEN json_extract(payload_json, '$.mayHaveBeenSent') = 1 THEN 'uncertain' ELSE state END)
         WHERE id = ? AND state IN ('pending_undo', 'staged_no_send', 'failed', 'uncertain')`,
      )
      .run(Date.now(), outboxId);
    if (discarded.changes === 0) {
      throw new KnownFailure("This message is already being sent or has been sent");
    }
    if (CHAT_KINDS.has(kind)) hideQueuedChatMessage(store, outboxId);
    const reopenedDraftInboxId = returnToDraft(store, payload);
    store.bumpRevision();
    return { cancelled: true, reopenedDraftInboxId } as const;
  });
}

/** Puts a discarded message back the way it was, or holds it when sending was turned off since. */
export function restoreOutboxItem(store: StoreDb, outboxId: string) {
  return store.transaction(() => {
    const { kind, payload } = readRow(store, outboxId);
    const isHeldNow = payload["heldAs"] === "pending_undo" && !store.allowSend;
    const state = isHeldNow
      ? heldStateSql("staged_no_send")
      : `json_extract(payload_json, '$.heldAs')`;
    const restored = store.db
      .prepare(
        `UPDATE outbox SET state = ${state}, updated_at = ?,
           payload_json = json_remove(payload_json, '$.heldAs')
         WHERE id = ? AND state = 'cancelled' AND json_extract(payload_json, '$.heldAs') IS NOT NULL`,
      )
      .run(Date.now(), outboxId);
    if (restored.changes === 0)
      throw new KnownFailure("This message can no longer be brought back");
    if (CHAT_KINDS.has(kind)) showQueuedChatMessage(store, outboxId);
    store.bumpRevision();
    return { ok: true } as const;
  });
}

/**
 * Queues a held message again, or sends one without looking for an answer first. Any other that is
 * queued already only has to wait for its turn.
 */
export async function sendOutboxItem(
  store: StoreDb,
  outboxId: string,
  hasSentCopy: SentCopyCheck,
): Promise<{ readonly state: string }> {
  const { kind, state, provider_ref: reason, payload } = readRow(store, outboxId);
  if (state === "pending_undo" && reason !== LOOKING_FOR_ANSWERS) return { state };
  if (readQueuedReaction(payload) !== undefined) return sendHeldReaction(store, outboxId);
  if (state === "uncertain" && kind === "agent_draft_approve" && !isMail(kind, payload)) {
    throw new KnownFailure(
      "Airdust cannot tell whether this was sent. Look in the conversation first",
    );
  }
  return CHAT_KINDS.has(kind)
    ? sendHeldChat(store, outboxId)
    : sendHeldMail(store, outboxId, hasSentCopy);
}
