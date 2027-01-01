// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";

import { KnownFailure } from "@airdust/shared/app/knownFailure";

import { sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import {
  CHANGED_IN_OUTBOX,
  DISCARDED_BEFORE,
  IS_CHANGED_SQL,
  IS_DISCARDED_SQL,
} from "./store/outboxMarks.ts";

interface QueuedMail {
  readonly outboxId: string;
  readonly state: string;
}

/** Leaves a mail in the outbox as it is, and has the next draft with this id be a new one. */
function releaseSendId(store: StoreDb, sendId: string): boolean {
  const released = store.db
    .prepare(
      `UPDATE outbox SET op_id = id, payload_json = json_remove(payload_json, '$.sendId')
       WHERE op_id = ?`,
    )
    .run(sendId);
  return released.changes > 0;
}

function findExistingSend(
  store: StoreDb,
  sendId: string,
  fingerprint: string,
): QueuedMail | "discarded" | "edited" | undefined {
  const known = sqlGet<QueuedMail & { readonly isKept: number; readonly isDiscarded: number }>(
    store.db,
    `SELECT id AS outboxId, state, ${IS_DISCARDED_SQL} AS isDiscarded,
       state NOT IN ('staged_no_send', 'failed', 'cancelled')
         OR state != 'cancelled' AND ${IS_CHANGED_SQL} AS isKept
     FROM outbox WHERE op_id = ? AND json_extract(payload_json, '$.fingerprint') = ?`,
    sendId,
    fingerprint,
  );
  if (known?.isKept === 1) return { outboxId: known.outboxId, state: known.state };
  if (known?.isDiscarded === 1) {
    releaseSendId(store, sendId);
    return "discarded";
  }
  const edited = sqlGet(
    store.db,
    `SELECT 1 FROM outbox WHERE op_id = ? AND state != 'cancelled' AND ${IS_CHANGED_SQL}`,
    sendId,
  );
  return edited === undefined ? undefined : "edited";
}

/**
 * Queues a draft once, also when the app sends it again because it did not hear back: the answer is
 * the mail it became. When the draft has changed since, it takes the place of a mail that is about
 * to go out, and one that is held or failed stays in Unsent. After one that may have gone out, it
 * is refused once, so that the app can say so. The same goes for one that was discarded in the
 * outbox. One that was changed there keeps its new text. A signature that Mail has or lacks by then
 * does not make it another draft, but leaving it out does.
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
    const existing = findExistingSend(store, sendId, fingerprint);
    if (existing !== undefined) return existing;
    store.db
      .prepare(
        `UPDATE outbox SET op_id = id, payload_json = json_remove(payload_json, '$.sendId')
         WHERE op_id = ? AND (state IN ('staged_no_send', 'failed') OR ${IS_DISCARDED_SQL})
           AND json_extract(payload_json, '$.fingerprint') IS NOT ?`,
      )
      .run(sendId, fingerprint);
    store.db
      .prepare(
        `DELETE FROM outbox WHERE op_id = ? AND (state IN ('staged_no_send', 'failed', 'cancelled')
           OR state = 'pending_undo' AND NOT ${IS_CHANGED_SQL}
             AND json_extract(payload_json, '$.mayHaveBeenSent') IS NOT 1)`,
      )
      .run(sendId);
    if (releaseSendId(store, sendId)) return "replaced";
    const queued = queue();
    store.db
      .prepare(
        `UPDATE outbox SET op_id = ?1, payload_json = json_set(payload_json, '$.sendId', ?1, '$.fingerprint', ?2)
         WHERE id = ?3`,
      )
      .run(sendId, fingerprint, queued.outboxId);
    return queued;
  });
  if (mail === "discarded") throw new KnownFailure(DISCARDED_BEFORE);
  if (mail === "edited") throw new KnownFailure(CHANGED_IN_OUTBOX);
  if (mail === "replaced") {
    throw new KnownFailure(
      "An earlier version of this may have been sent already. This text is not sent yet",
    );
  }
  return mail;
}
