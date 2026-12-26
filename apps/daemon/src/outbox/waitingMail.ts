import { sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { WAITING_FOR_NETWORK } from "./waitingForNetwork.ts";

/** Why a queued mail has not left yet: Mail, or macOS on its behalf, has not answered Airdust. */
export const WAITING_FOR_MAIL = "waiting_for_mail";

/** Whether Mail answers: "quiet" when it was asked a while ago and still does not. */
export type MailAnswer = () => "asked" | "quiet" | "answered";

/** Whether a message in the outbox goes out with Mail. */
export function isMail(kind: string, payload: Record<string, unknown>): boolean {
  if (kind === "agent_draft_approve") return payload["kind"] === "mail";
  return kind === "mail_new" || kind === "mail_reply";
}

/** Whether something is queued that may go out with Mail. */
export function hasQueuedMail(store: StoreDb): boolean {
  const queued = sqlGet(
    store.db,
    `SELECT 1 FROM outbox WHERE state = 'pending_undo'
       AND kind IN ('mail_new', 'mail_reply', 'agent_draft_approve') LIMIT 1`,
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
      .prepare(
        `UPDATE outbox SET provider_ref = ?
         WHERE id = ? AND (provider_ref IS NULL OR provider_ref = ?)`,
      )
      .run(WAITING_FOR_MAIL, id, WAITING_FOR_NETWORK);
    if (marked.changes > 0) store.bumpRevision();
  }
  return answer !== "answered";
}
