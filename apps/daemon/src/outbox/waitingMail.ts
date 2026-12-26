import { isMailMeeting } from "../store/meetingPayload.ts";
import { sqlGet } from "../store/queryRows.ts";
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
