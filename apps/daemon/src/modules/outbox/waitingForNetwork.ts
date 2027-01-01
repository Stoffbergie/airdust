// @effect-diagnostics globalDate:off
import { sqlAll } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { IS_LOOKED_AT_SQL, rememberWhatIsAnswered } from "./answeredMeanwhile.ts";
import type { ClaimedOutboxRow } from "./outboxPolicy.ts";
import { heldStateSql } from "./store/heldState.ts";
import { LOOKING_FOR_ANSWERS, WAITING_FOR_NETWORK, WAITS_FOR_NETWORK_SQL } from "./waitReasons.ts";

/** What a send adapter answers when no connection was made, so nothing can have been delivered. */
export const NEVER_CONNECTED = "error:offline";

const MARK_WAITED_SQL = `payload_json = json_set(payload_json, '$.hasWaited', 1, '$.waitedAt', ?2)`;

/** Accounts that could not be reached with a message since the connection came back. */
const triedInVain = new Set<string>();

/** Has everything that waits count as not tried yet, as there is a connection again. */
export function forgetTriedAccounts(): void {
  triedInVain.clear();
}

/** Says of everything queued that it waits for a connection, which it does until it is sent. */
export function holdForNetwork(store: StoreDb, awayFromMs?: number): void {
  const now = Date.now();
  const minWaitedAt = awayFromMs ?? now;
  const held = store.db
    .prepare(
      `UPDATE outbox SET updated_at = ?2, ${MARK_WAITED_SQL},
         provider_ref = IIF(coalesce(provider_ref, ?3) = ?3, ?1, provider_ref)
       WHERE state = 'pending_undo' AND (coalesce(provider_ref, ?3) = ?3
         OR json_extract(payload_json, '$.hasWaited') IS NULL
         OR coalesce(json_extract(payload_json, '$.waitedAt'), 0) < ?4)`,
    )
    .run(WAITING_FOR_NETWORK, now, LOOKING_FOR_ANSWERS, minWaitedAt);
  rememberWhatIsAnswered(store);
  if (held.changes > 0) store.bumpRevision();
}

/** Lists the accounts something waits for that was not tried since the connection came back. */
export function listUntriedAccounts(store: StoreDb): Array<string> {
  return sqlAll<{ readonly account_id: string }>(
    store.db,
    `SELECT DISTINCT account_id FROM outbox WHERE ${WAITS_FOR_NETWORK_SQL}`,
  )
    .map((row) => row.account_id)
    .filter((id) => !triedInVain.has(id));
}

/** Says of the replies that waited for a connection that their conversation is looked at first. */
export function lookForAnswers(store: StoreDb): void {
  const looked = store.db
    .prepare(
      `UPDATE outbox SET provider_ref = ?
       WHERE state = 'pending_undo' AND provider_ref = ? AND NOT ${IS_LOOKED_AT_SQL}`,
    )
    .run(LOOKING_FOR_ANSWERS, WAITING_FOR_NETWORK);
  if (looked.changes > 0) store.bumpRevision();
}

/**
 * Puts a message that certainly did not leave this Mac back where it was in the queue. It is held
 * instead when sending was turned off in the meantime, also if it is on again. Everything else for
 * the same account waits with it.
 */
export function returnToQueue(
  store: StoreDb,
  row: ClaimedOutboxRow,
  sendingStopsAtClaim: number,
): void {
  const state =
    store.sendingStops === sendingStopsAtClaim ? `'pending_undo'` : heldStateSql("staged_no_send");
  const now = Date.now();
  store.db
    .prepare(
      `UPDATE outbox SET state = ${state}, provider_ref = ?1, updated_at = ?2, ${MARK_WAITED_SQL}
       WHERE id = ?3 AND state = 'dispatching'`,
    )
    .run(WAITING_FOR_NETWORK, now, row.id);
  store.db
    .prepare(
      `UPDATE outbox SET provider_ref = ?1, ${MARK_WAITED_SQL}
       WHERE state = 'pending_undo' AND provider_ref IS NULL
         AND account_id = ?3`,
    )
    .run(WAITING_FOR_NETWORK, now, row.accountId);
  triedInVain.add(row.accountId);
  rememberWhatIsAnswered(store, { accountId: row.accountId });
  store.bumpRevision();
}
