// @effect-diagnostics globalDate:off
import { sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { WITHOUT_CHAT_FILTER } from "./chatOutboxReconcile.ts";

/** How long a message can still be cancelled before it goes out. */
export const UNDO_GRACE_MS = 5_000;

/** Why a queued mail has not left yet: Mail, or macOS on its behalf, has not answered Airdust. */
export const WAITING_FOR_MAIL = "waiting_for_mail";

const DUE_MAIL_FILTER = `state = 'pending_undo' AND created_at <= ? ${WITHOUT_CHAT_FILTER}`;

function hasDueMail(store: StoreDb, cutoffMs: number): boolean {
  const row = sqlGet(store.db, `SELECT 1 FROM outbox WHERE ${DUE_MAIL_FILTER} LIMIT 1`, cutoffMs);
  return row !== undefined;
}

function markDueMail(store: StoreDb, cutoffMs: number, isWaiting: boolean): void {
  const note = isWaiting ? WAITING_FOR_MAIL : null;
  const marked = store.db
    .prepare(
      `UPDATE outbox SET provider_ref = ? WHERE ${DUE_MAIL_FILTER} AND provider_ref IS NOT ?`,
    )
    .run(note, cutoffMs, note);
  if (marked.changes > 0) store.bumpRevision();
}

/**
 * Whether the mail that is due has to stay queued, because Mail does not answer yet. It can still
 * be cancelled then, and says in the window what it waits for.
 */
export async function holdUnansweredMail(
  store: StoreDb,
  isMailAnswering: () => Promise<boolean>,
): Promise<boolean> {
  const cutoffMs = Date.now() - UNDO_GRACE_MS;
  if (!hasDueMail(store, cutoffMs)) return false;
  const isWaiting = !(await isMailAnswering());
  markDueMail(store, cutoffMs, isWaiting);
  return isWaiting;
}
