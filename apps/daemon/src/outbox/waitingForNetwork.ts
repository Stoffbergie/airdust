// @effect-diagnostics globalDate:off
import { heldStateSql } from "../store/heldState.ts";
import { sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";

/** Why a queued message has not left yet: there is no connection. */
export const WAITING_FOR_NETWORK = "waiting_for_network";

/** What a send adapter answers when no connection was made, so nothing can have been delivered. */
export const NEVER_CONNECTED = "error:offline";

/** Says of everything queued that it waits for a connection, which it does until it is sent. */
export function holdForNetwork(store: StoreDb): void {
  const held = store.db
    .prepare(
      `UPDATE outbox SET provider_ref = ?1, updated_at = ?2
       WHERE state = 'pending_undo' AND provider_ref IS NULL`,
    )
    .run(WAITING_FOR_NETWORK, Date.now());
  if (held.changes > 0) store.bumpRevision();
}

/** Whether something that waited for a connection was not tried since there is one again. */
export function hasUntriedMessage(store: StoreDb, backAtMs: number): boolean {
  const untried = sqlGet(
    store.db,
    `SELECT 1 FROM outbox WHERE state = 'pending_undo' AND provider_ref = ? AND updated_at <= ?`,
    WAITING_FOR_NETWORK,
    backAtMs,
  );
  return untried !== undefined;
}

/**
 * Puts a message that certainly did not leave this Mac back where it was in the queue. It is held
 * instead when sending was turned off in the meantime, also if it is on again. Everything else for
 * the same account waits with it.
 */
export function returnToQueue(store: StoreDb, outboxId: string, sendingStopsAtClaim: number): void {
  const state =
    store.sendingStops === sendingStopsAtClaim ? `'pending_undo'` : heldStateSql("staged_no_send");
  store.db
    .prepare(
      `UPDATE outbox SET state = ${state}, provider_ref = ?, updated_at = ?
       WHERE id = ? AND state = 'dispatching'`,
    )
    .run(WAITING_FOR_NETWORK, Date.now(), outboxId);
  store.db
    .prepare(
      `UPDATE outbox SET provider_ref = ?, updated_at = ?
       WHERE state = 'pending_undo' AND account_id = (SELECT account_id FROM outbox WHERE id = ?)`,
    )
    .run(WAITING_FOR_NETWORK, Date.now(), outboxId);
  store.bumpRevision();
}
