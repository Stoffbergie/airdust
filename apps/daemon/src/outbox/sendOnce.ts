// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";

import { sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";

interface QueuedMail {
  readonly outboxId: string;
  readonly state: string;
}

/**
 * Queues a draft once, also when the app sends it again because it did not hear back: the answer is
 * the mail it became. When the draft has changed since, it takes the place of a mail that is about
 * to go out, and one that is held or failed stays in Unsent. After one that may have gone out, it
 * is refused once, so that the app can say so. A signature that Mail has or lacks by then does not
 * make it another draft, but leaving it out does.
 */
export function sendOnce(
  store: StoreDb,
  { sendId, withSignature, ...text }: Record<string, unknown>,
  queue: () => QueuedMail,
): QueuedMail {
  if (typeof sendId !== "string") return queue();
  const draft = withSignature === false ? { ...text, withSignature } : text;
  const fingerprint = NodeCrypto.createHash("sha256").update(JSON.stringify(draft)).digest("hex");
  const mail = store.transaction(() => {
    const sent = sqlGet<QueuedMail & { readonly fingerprint: string }>(
      store.db,
      `SELECT id AS outboxId, state, json_extract(payload_json, '$.fingerprint') AS fingerprint
       FROM outbox WHERE op_id = ? AND state NOT IN ('staged_no_send', 'failed', 'cancelled')`,
      sendId,
    );
    if (sent?.fingerprint === fingerprint) return { outboxId: sent.outboxId, state: sent.state };
    store.db
      .prepare(
        `UPDATE outbox SET op_id = id, payload_json = json_remove(payload_json, '$.sendId')
         WHERE op_id = ? AND state IN ('staged_no_send', 'failed')
           AND json_extract(payload_json, '$.fingerprint') IS NOT ?`,
      )
      .run(sendId, fingerprint);
    store.db
      .prepare(
        `DELETE FROM outbox WHERE op_id = ? AND (state IN ('staged_no_send', 'failed', 'cancelled')
           OR state = 'pending_undo' AND json_extract(payload_json, '$.mayHaveBeenSent') IS NOT 1)`,
      )
      .run(sendId);
    const released = store.db
      .prepare(
        `UPDATE outbox SET op_id = id, payload_json = json_remove(payload_json, '$.sendId')
         WHERE op_id = ?`,
      )
      .run(sendId);
    if (released.changes > 0) return undefined;
    const queued = queue();
    store.db
      .prepare(
        `UPDATE outbox SET op_id = ?1, payload_json = json_set(payload_json, '$.sendId', ?1, '$.fingerprint', ?2)
         WHERE id = ?3`,
      )
      .run(sendId, fingerprint, queued.outboxId);
    return queued;
  });
  if (mail === undefined) {
    throw new Error(
      "An earlier version of this may have been sent already. This text is not sent yet",
    );
  }
  return mail;
}
