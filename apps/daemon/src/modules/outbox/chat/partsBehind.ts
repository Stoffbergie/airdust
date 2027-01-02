// @effect-diagnostics globalDate:off
import { sqlAll, sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { heldStateSql } from "../store/heldState.ts";

/**
 * Stops the parts of a message that waited behind one the person took out, so that only the person
 * sends the rest. Each then says that it was not sent.
 */
export function holdPartsBehind(store: StoreDb, outboxId: string): void {
  const taken = sqlGet<{ readonly wholeId: string; readonly place: number }>(
    store.db,
    `SELECT coalesce(payload_json ->> '$.partOf', id) AS wholeId,
       coalesce(payload_json ->> '$.place', 0) AS place FROM outbox WHERE id = ?`,
    outboxId,
  );
  if (taken === undefined) return;
  const held = sqlAll<{ readonly itemId: string }>(
    store.db,
    `UPDATE outbox SET state = ${heldStateSql("failed")}, provider_ref = 'error:part_left_out',
       updated_at = ?1
     WHERE state = 'pending_undo' AND payload_json ->> '$.partOf' = ?2
       AND payload_json ->> '$.place' > ?3
     RETURNING op_id AS itemId`,
    Date.now(),
    taken.wholeId,
    taken.place,
  );
  for (const { itemId } of held) {
    store.db.prepare(`UPDATE items SET flags_mask = flags_mask | 64 WHERE id = ?`).run(itemId);
  }
  if (held.length > 0) store.bumpRevision();
}

/**
 * Takes out the parts of a message that is a draft again, which has all of them itself. None can be
 * brought back after that, also not one the person took out before.
 */
export function takeBackParts(store: StoreDb, outboxId: string): void {
  const taken = sqlAll<{ readonly itemId: string }>(
    store.db,
    `UPDATE outbox SET state = 'cancelled', updated_at = ?,
       payload_json = json_remove(payload_json, '$.heldAs')
     WHERE payload_json ->> '$.partOf' = ? AND state IN ('pending_undo', 'staged_no_send', 'failed', 'cancelled')
     RETURNING op_id AS itemId`,
    Date.now(),
    outboxId,
  );
  for (const { itemId } of taken) store.deleteItem(itemId);
}
