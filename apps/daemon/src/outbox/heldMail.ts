// @effect-diagnostics globalDate:off
import { reopenDraftToEdit } from "../store/draftApprovals.ts";
import { parseJsonSafe, sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { describeMail } from "./cancelOutboxMail.ts";
import type { ClaimedOutboxRow, OutboxDeliveryOutcome } from "./outboxPolicy.ts";
import { IS_LOOKING_SQL } from "./waitReasons.ts";

const HELD_MAIL_FILTER = `(state IN ('staged_no_send', 'failed', 'uncertain') OR ${IS_LOOKING_SQL})
  AND kind IN ('mail_new', 'mail_reply', 'agent_draft_approve')`;

interface HeldRow {
  readonly account_id: string;
  readonly state: string;
  readonly kind: string;
  readonly payload_json: string;
}

function readHeldMail(store: StoreDb, outboxId: string) {
  const row = sqlGet<HeldRow>(
    store.db,
    `SELECT account_id, state, kind, payload_json FROM outbox WHERE id = ? AND ${HELD_MAIL_FILTER}`,
    outboxId,
  );
  if (row === undefined) throw new Error("This message is already being sent or has been sent");
  return { ...row, payload: parseJsonSafe<Record<string, unknown>>(row.payload_json, {}) };
}

/** Looks for the copy of a mail in Sent, or returns nothing when that cannot be told. */
export type SentCopyCheck = (messageId: string, accountId: string) => boolean | undefined;

/** Looks in Sent once more before a mail that may have been sent before goes out again. */
export function checkEarlierSend(
  row: ClaimedOutboxRow,
  hasSentCopy: SentCopyCheck | undefined,
): OutboxDeliveryOutcome | undefined {
  const messageId = row.payload["messageId"];
  if (row.payload["mayHaveBeenSent"] !== 1 || typeof messageId !== "string") return undefined;
  const isFound = hasSentCopy?.(messageId, row.accountId);
  if (isFound === undefined) return { status: "uncertain", reason: "sent_not_readable" };
  return isFound ? { status: "confirmed", providerRef: messageId } : undefined;
}

function findSentCopy(
  row: ReturnType<typeof readHeldMail>,
  hasSentCopy: SentCopyCheck,
): { readonly messageId: string; readonly isFound: boolean | undefined } | undefined {
  const messageId = row.payload["messageId"];
  if (row.state !== "uncertain" || typeof messageId !== "string") return undefined;
  return { messageId, isFound: hasSentCopy(messageId, row.account_id) };
}

function confirmHeldMail(store: StoreDb, outboxId: string, messageId: string): void {
  store.db
    .prepare(
      `UPDATE outbox SET state = 'confirmed', provider_ref = ?, updated_at = ?
       WHERE id = ? AND ${HELD_MAIL_FILTER}`,
    )
    .run(messageId, Date.now(), outboxId);
  store.bumpRevision();
}

/** Queues a mail that was held back, failed or may not have arrived, unless Sent already has it. */
export function sendHeldMail(
  store: StoreDb,
  outboxId: string,
  hasSentCopy: SentCopyCheck,
): { readonly state: "confirmed" | "pending_undo" } {
  if (!store.allowSend) throw new Error("Turn on sending first");
  const row = readHeldMail(store, outboxId);
  const copy = findSentCopy(row, hasSentCopy);
  if (copy?.isFound === true) {
    confirmHeldMail(store, outboxId, copy.messageId);
    return { state: "confirmed" };
  }
  if (copy !== undefined && copy.isFound === undefined) {
    throw new Error(
      "Airdust cannot tell whether this was sent. Look in Sent, and use Edit to send it again",
    );
  }
  const payload = `json_set(json_remove(payload_json, '$.newestSeenAt'), '$.sendAnyway', 1)`;
  const marked =
    row.state === "uncertain" ? `json_set(${payload}, '$.mayHaveBeenSent', 1)` : payload;
  const now = Date.now();
  store.db
    .prepare(
      `UPDATE outbox SET state = 'pending_undo', provider_ref = NULL, send_at = NULL, created_at = ?, updated_at = ?,
         payload_json = ${marked}
       WHERE id = ? AND ${HELD_MAIL_FILTER}`,
    )
    .run(now, now, outboxId);
  store.bumpRevision();
  return { state: "pending_undo" };
}

/**
 * Returns what was written in a held mail, unless Sent already has it. The mail stays held until
 * that is saved, but a drafted one is taken out right away and its draft waits for approval again.
 */
export function takeHeldMailToEdit(store: StoreDb, outboxId: string, hasSentCopy: SentCopyCheck) {
  const row = readHeldMail(store, outboxId);
  const copy = findSentCopy(row, hasSentCopy);
  if (copy?.isFound === true) {
    confirmHeldMail(store, outboxId, copy.messageId);
    throw new Error("This was already sent");
  }
  if (row.kind === "agent_draft_approve") {
    reopenDraftToEdit(store, String(row.payload["inboxId"]), outboxId);
  }
  const mayHaveBeenSent = row.state === "uncertain";
  return { mail: describeMail(outboxId, row.kind, row.payload, mayHaveBeenSent), mayHaveBeenSent };
}

/** Puts a discarded mail back the way it was held. */
export function restoreHeldMail(store: StoreDb, outboxId: string): { readonly ok: true } {
  const restored = store.db
    .prepare(
      `UPDATE outbox SET state = json_extract(payload_json, '$.heldAs'), updated_at = ?
       WHERE id = ? AND state = 'cancelled' AND json_extract(payload_json, '$.heldAs') IS NOT NULL`,
    )
    .run(Date.now(), outboxId);
  if (restored.changes === 0) throw new Error("This message can no longer be brought back");
  store.bumpRevision();
  return { ok: true };
}

/** Takes a held mail out of the outbox. */
export function discardHeldMail(store: StoreDb, outboxId: string): { readonly cancelled: true } {
  const { state } = readHeldMail(store, outboxId);
  store.db
    .prepare(
      `UPDATE outbox SET state = 'cancelled', updated_at = ?,
         payload_json = json_set(payload_json, '$.heldAs', ?)
       WHERE id = ?`,
    )
    .run(Date.now(), state, outboxId);
  store.bumpRevision();
  return { cancelled: true };
}
