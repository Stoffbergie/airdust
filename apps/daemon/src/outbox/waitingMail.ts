// @effect-diagnostics globalDate:off
import { hasSentCopyByMessageId } from "../adapters/mail/mailEnvelopeLookup.ts";
import { isMailMeeting } from "../store/meetingPayload.ts";
import { sqlAll, sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { WAITING_FOR_MAIL, WAITING_FOR_NETWORK } from "./waitReasons.ts";

/** Whether Mail answers: "quiet" when it was asked a while ago and still does not. */
export type MailAnswer = () => "asked" | "quiet" | "answered";

/** Whether a message in the outbox goes out with Mail. */
export function isMail(kind: string, payload: Record<string, unknown>): boolean {
  if (kind === "agent_draft_approve") return payload["kind"] === "mail";
  return kind === "mail_new" || kind === "mail_reply" || isMailMeeting(kind);
}

/** Whether something is queued that may go out with Mail. */
export function hasQueuedMail(store: StoreDb): boolean {
  const queued = sqlGet(
    store.db,
    `SELECT 1 FROM outbox WHERE state = 'pending_undo'
       AND (kind IN ('mail_new', 'mail_reply', 'agent_draft_approve')
         OR kind LIKE 'mail_meeting_%') LIMIT 1`,
  );
  return store.allowSend && queued !== undefined;
}

/**
 * Whether Mail is sending something, or may still be passing on what it was handed in the last
 * `restMs`, also when that was discarded since. It is done with a mail once the copy is among the
 * sent ones. A change of the calendar that told nobody handed it nothing.
 */
export function isMailGoingOut(store: StoreDb, restMs: number): boolean {
  const rows = sqlAll<{ readonly state: string; readonly messageId: string | null }>(
    store.db,
    `SELECT state, payload_json ->> '$.messageId' AS messageId FROM outbox
     WHERE (state = 'dispatching'
         OR (updated_at > ?1 AND coalesce(payload_json ->> '$.triedAt', updated_at) > ?1
           AND provider_ref IS NOT 'calendar'
           AND (state IN ('confirmed', 'uncertain') OR payload_json ->> '$.heldAs' = 'uncertain')))
       AND (kind IN ('mail_new', 'mail_reply') OR kind LIKE 'mail_meeting_%'
         OR (kind = 'agent_draft_approve' AND payload_json ->> '$.kind' = 'mail'))`,
    Date.now() - restMs,
  );
  return rows.some(
    ({ state, messageId }) =>
      state === "dispatching" || messageId === null || hasSentCopyByMessageId(messageId) !== true,
  );
}

/**
 * Whether a mail has to stay queued because Mail does not answer yet. It can still be cancelled
 * then, and after a while says in the window what it waits for.
 */
export function holdUnansweredMail(
  store: StoreDb,
  id: string,
  checkMail: MailAnswer = () => "answered",
): boolean {
  const answer = checkMail();
  if (answer === "quiet") {
    const marked = store.db
      .prepare(`UPDATE outbox SET provider_ref = ?1 WHERE id = ?2 AND provider_ref IS NOT ?1`)
      .run(WAITING_FOR_MAIL, id);
    if (marked.changes > 0) store.bumpRevision();
  }
  return answer !== "answered";
}

/** Says of the mails that waited for Mail that only a connection is missing now. */
export function stopWaitingForMail(store: StoreDb): void {
  const released = store.db
    .prepare(`UPDATE outbox SET provider_ref = ? WHERE state = 'pending_undo' AND provider_ref = ?`)
    .run(WAITING_FOR_NETWORK, WAITING_FOR_MAIL);
  if (released.changes > 0) store.bumpRevision();
}
