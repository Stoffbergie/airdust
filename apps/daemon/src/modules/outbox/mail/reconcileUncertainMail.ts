// @effect-diagnostics globalDate:off
import { parseJsonSafe, sqlAll } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { settleMeetingMail } from "../calendar/mailMeetingResult.ts";

/** Reconciles `uncertain` mail outbox rows to `confirmed` if Sent contains their stamped Message-ID. */
export function reconcileUncertainMailOutbox(
  store: StoreDb,
  hasSentCopy: (messageId: string) => boolean | undefined,
): number {
  const rows = sqlAll<{ readonly id: string; readonly payload_json: string }>(
    store.db,
    `SELECT id, payload_json FROM outbox
     WHERE state = 'uncertain'
       AND (kind IN ('mail_new', 'mail_reply', 'agent_draft_approve') OR kind LIKE 'mail_meeting_%')`,
  );
  let reconciled = 0;
  for (const row of rows) {
    const payload = parseJsonSafe<Record<string, unknown>>(row.payload_json, {});
    const messageId = typeof payload["messageId"] === "string" ? payload["messageId"] : "";
    if (messageId.length > 0 && hasSentCopy(messageId) === true) {
      store.db
        .prepare(
          `UPDATE outbox SET state = 'confirmed', provider_ref = ?, updated_at = ? WHERE id = ? AND state = 'uncertain'`,
        )
        .run(messageId, Date.now(), row.id);
      settleMeetingMail(store, row.id);
      reconciled += 1;
    }
  }
  if (reconciled > 0) {
    store.bumpRevision();
  }
  return reconciled;
}
