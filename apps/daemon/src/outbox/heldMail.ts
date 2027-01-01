// @effect-diagnostics globalDate:off
import { KnownFailure } from "@airdust/shared/knownFailure";

import { reopenDraftToEdit } from "../store/draftApprovals.ts";
import { parseJsonSafe, sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { describeMail } from "./cancelOutboxMail.ts";
import type { ClaimedOutboxRow, OutboxDeliveryOutcome } from "./outboxPolicy.ts";
import { IS_LOOKING_SQL, SENT_AGAIN_SQL, SENT_BY_PERSON_SQL } from "./waitReasons.ts";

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
  if (row === undefined)
    throw new KnownFailure("This message is already being sent or has been sent");
  return { ...row, payload: parseJsonSafe<Record<string, unknown>>(row.payload_json, {}) };
}

/** Looks for the copy of a mail in Sent, or returns nothing when that cannot be told. */
export type SentCopyCheck = (messageId: string, accountId: string) => boolean | undefined;

/** Looks in Sent once more before a mail that may have been sent before goes out again. */
export function checkEarlierSend(
  row: ClaimedOutboxRow,
  hasSentCopy: SentCopyCheck | undefined,
): OutboxDeliveryOutcome | undefined {
  const { messageId, mayHaveBeenSent, wasInDoubt } = row.payload;
  const needsLook = mayHaveBeenSent === 1 || wasInDoubt === 1;
  if (!needsLook || typeof messageId !== "string") return undefined;
  const isFound = hasSentCopy?.(messageId, row.accountId);
  if (isFound === undefined) return { status: "uncertain", reason: "sent_not_readable" };
  return isFound ? { status: "confirmed", providerRef: messageId } : undefined;
}

function findSentCopy(
  row: ReturnType<typeof readHeldMail>,
  hasSentCopy: SentCopyCheck,
): { readonly messageId: string; readonly isFound: boolean | undefined } | undefined {
  const { messageId, wasInDoubt } = row.payload;
  const needsLook = row.state === "uncertain" || wasInDoubt === 1;
  if (!needsLook || typeof messageId !== "string") return undefined;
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
  if (!store.allowSend) throw new KnownFailure("Turn on sending first");
  const row = readHeldMail(store, outboxId);
  const copy = findSentCopy(row, hasSentCopy);
  if (copy?.isFound === true) {
    confirmHeldMail(store, outboxId, copy.messageId);
    return { state: "confirmed" };
  }
  if (copy !== undefined && copy.isFound === undefined) {
    throw new KnownFailure(
      "Airdust cannot tell whether this was sent. Look in Sent, and use Edit to send it again",
    );
  }
  const marked = row.state === "uncertain" ? SENT_AGAIN_SQL : SENT_BY_PERSON_SQL;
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
    throw new KnownFailure("This was already sent");
  }
  let reopenedDraftInboxId: string | undefined;
  if (row.kind === "agent_draft_approve") {
    reopenedDraftInboxId = String(row.payload["inboxId"]);
    reopenDraftToEdit(store, reopenedDraftInboxId, outboxId);
  }
  const mayHaveBeenSent = row.state === "uncertain";
  const mail = describeMail(store, {
    id: outboxId,
    kind: row.kind,
    payload: { ...row.payload, sendId: undefined },
    mayHaveBeenSent,
  });
  return {
    mail,
    mayHaveBeenSent,
    ...(reopenedDraftInboxId === undefined ? {} : { reopenedDraftInboxId }),
  };
}
