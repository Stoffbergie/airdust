// @effect-diagnostics globalDate:off
import { heldStateSql } from "../store/heldState.ts";
import type { StoreDb } from "../store/StoreDb.ts";

/** Why a queued message has not left yet: there is no connection. */
export const WAITING_FOR_NETWORK = "waiting_for_network";

/** What a send adapter answers when no connection was made, so nothing can have been delivered. */
export const NEVER_CONNECTED = "error:offline";

/** Says of everything queued that it waits for a connection. It can still be changed or cancelled. */
export function holdForNetwork(store: StoreDb): void {
  const held = store.db
    .prepare(
      `UPDATE outbox SET provider_ref = ?1, updated_at = ?2
       WHERE state = 'pending_undo' AND provider_ref IS NOT ?1`,
    )
    .run(WAITING_FOR_NETWORK, Date.now());
  if (held.changes > 0) store.bumpRevision();
}

/** Has everything that waited for a connection go out in its turn again. */
export function releaseFromNetwork(store: StoreDb): void {
  const released = store.db
    .prepare(
      `UPDATE outbox SET provider_ref = NULL, updated_at = ?
       WHERE state = 'pending_undo' AND provider_ref = ?`,
    )
    .run(Date.now(), WAITING_FOR_NETWORK);
  if (released.changes > 0) store.bumpRevision();
}

/**
 * Puts a message that certainly did not leave this Mac back where it was in the queue. It is held
 * instead when sending was turned off in the meantime, also if it is on again.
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
  store.bumpRevision();
}
