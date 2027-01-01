// @effect-diagnostics globalDate:off
import { parseJsonSafe, sqlAll, sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { isMail } from "./mail/waitingMail.ts";
import { IS_OVERTAKEN_SQL } from "./outboxLanes.ts";
import type { ClaimedOutboxRow } from "./outboxPolicy.ts";

/** How often a message is sent in total before it says that it was not sent. */
const MAX_TRIES = 3;
const FIRST_PAUSE_MS = 2000;
const LATER_PAUSE_MS = 10_000;
/** After this, a message that turns out to be missing says so, as nobody expects it to go any more. */
const TRY_AGAIN_WITHIN_MS = 3_600_000;

/** Why a message that was looked for is not there. */
const NOT_ARRIVED = "error:not_arrived";

/** What certainly kept a message on this Mac and can pass by itself. Every other refusal is final. */
const PASSING_FAILURES = new Set([
  NOT_ARRIVED,
  "error:sign_in_failed",
  "error:upload_failed",
  "failed_before_send",
  "import_failed",
  "import_mailbox_not_found",
  "mail_not_running",
  "script_failed",
  "timed_out",
  "worker_failed",
]);

const TRIES_SQL = `coalesce(payload_json ->> '$.tries', 0)`;

/** SQL for when the app first turned a message down because it got too much at once. */
const LIMITED_AT_SQL = `coalesce(payload_json ->> '$.limitedAt', ?1)`;

/** SQL for the payload of a message that was tried once more. */
export const COUNT_TRY_SQL = `json_set(payload_json, '$.tries', ${TRIES_SQL} + 1)`;

/** SQL for the payload of a message that Airdust never sends again by itself. */
export const NO_MORE_TRIES_SQL = `json_set(payload_json, '$.tries', ${String(MAX_TRIES)})`;

/**
 * Queues a message again that failed in a way that can pass, and returns whether it did. Its time
 * in the conversation stays the same. Turning sending off meanwhile ends it.
 */
export function tryAgainSoon(
  store: StoreDb,
  { id }: Pick<ClaimedOutboxRow, "id">,
  { reason, sendingStops }: { readonly reason: string; readonly sendingStops: number },
): boolean {
  if (store.sendingStops !== sendingStops || !PASSING_FAILURES.has(reason)) return false;
  const now = Date.now();
  const queued = store.db
    .prepare(
      `UPDATE outbox SET state = 'pending_undo', provider_ref = NULL, updated_at = ?1,
         send_at = ?1 + iif(${TRIES_SQL} = 0, ${String(FIRST_PAUSE_MS)}, ${String(LATER_PAUSE_MS)}),
         payload_json = ${COUNT_TRY_SQL}
       WHERE id = ?2 AND state = 'dispatching' AND account_id NOT LIKE 'whatsapp:%'
         AND ${TRIES_SQL} + 1 < ${String(MAX_TRIES)}`,
    )
    .run(now, id);
  if (queued.changes === 0) return false;
  store.bumpRevision();
  return true;
}

/**
 * Queues a message again that its app turned down because it got too much at once, for when the app
 * takes more. That uses up no try, but it does not go on for ever.
 */
export function tryAgainAfterLimit(
  store: StoreDb,
  { id }: Pick<ClaimedOutboxRow, "id">,
  { waitMs, sendingStops }: { readonly waitMs: number; readonly sendingStops: number },
): boolean {
  if (store.sendingStops !== sendingStops) return false;
  const now = Date.now();
  const queued = store.db
    .prepare(
      `UPDATE outbox SET state = 'pending_undo', provider_ref = NULL, updated_at = ?1,
         send_at = ?1 + ?2,
         payload_json = json_set(payload_json, '$.limitedAt', ${LIMITED_AT_SQL})
       WHERE id = ?3 AND state = 'dispatching'
         AND ?1 + ?2 - ${LIMITED_AT_SQL} < ${String(TRY_AGAIN_WITHIN_MS)}`,
    )
    .run(now, waitMs, id);
  if (queued.changes === 0) return false;
  store.bumpRevision();
  return true;
}

/** A message that nobody knows of whether it arrived. */
export interface DoubtfulRow {
  readonly id: string;
  readonly state: string;
  readonly account_id: string;
  readonly kind: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly created_at: number;
  readonly updated_at: number;
}

/** Reads messages of the outbox in the order they were written. */
export function readDoubtful(store: StoreDb, where: string, ...params: string[]): DoubtfulRow[] {
  return sqlAll<Omit<DoubtfulRow, "payload"> & { readonly payload_json: string }>(
    store.db,
    `SELECT id, state, account_id, kind, payload_json, created_at, updated_at FROM outbox
     WHERE ${where} ORDER BY created_at, rowid`,
    ...params,
  ).map(({ payload_json: json, ...row }) => ({ ...row, payload: parseJsonSafe(json, {}) }));
}

/** When something was last tried. A row can change after that, as when Airdust starts again. */
export function readLastTryAt({ payload, updated_at: updatedAt }: DoubtfulRow): number {
  const { triedAt } = payload;
  return typeof triedAt === "number" ? triedAt : updatedAt;
}

const isOvertaken = (store: StoreDb, outboxId: string): boolean =>
  sqlGet(store.db, `SELECT 1 FROM outbox WHERE id = ? AND ${IS_OVERTAKEN_SQL}`, outboxId) !==
  undefined;

/**
 * WhatsApp can still send what it was given later, and a mail that Mail was given can be out
 * without a copy in Sent, so there only the person sends it again. A mail that Mail certainly did
 * not take is tried again by `tryAgainSoon`. Once the person decided about a message in doubt,
 * Airdust only looks for it. One that a later message in the same chat passed would come too late.
 */
function canGoAgain(store: StoreDb, row: DoubtfulRow, nowMs: number): boolean {
  const { tries, mayHaveBeenSent } = row.payload;
  const isMailInDoubt = row.state === "uncertain" && isMail(row.kind, row.payload);
  return (
    store.allowSend &&
    !isMailInDoubt &&
    !row.account_id.startsWith("whatsapp:") &&
    mayHaveBeenSent !== 1 &&
    Number(tries ?? 0) < MAX_TRIES &&
    nowMs - readLastTryAt(row) < TRY_AGAIN_WITHIN_MS &&
    !isOvertaken(store, row.id)
  );
}

/**
 * Decides about a message that was looked for and is missing: it goes out again at once, or says
 * that it was not sent. Then it is looked for once more before it goes out again. Does nothing when
 * it changed since it was looked for.
 */
export function settleMissing(store: StoreDb, row: DoubtfulRow): void {
  const now = Date.now();
  const goesAgain = canGoAgain(store, row, now);
  if (!goesAgain && row.state === "failed") return;
  const outcome = goesAgain
    ? `state = 'pending_undo', provider_ref = NULL, send_at = ?1`
    : `state = 'failed', provider_ref = '${NOT_ARRIVED}',
       payload_json = json_set(json_remove(payload_json, '$.mayHaveBeenSent'), '$.wasInDoubt', 1)`;
  const settled = store.db
    .prepare(
      `UPDATE outbox SET ${outcome}, updated_at = ?1
       WHERE id = ?2 AND state = ?3 AND updated_at = ?4`,
    )
    .run(now, row.id, row.state, row.updated_at);
  if (settled.changes === 0) return;
  if (!goesAgain) {
    store.db
      .prepare(
        `UPDATE items SET flags_mask = flags_mask | 64
         WHERE id = (SELECT op_id FROM outbox WHERE id = ?) AND id LIKE 'msg-local-%'`,
      )
      .run(row.id);
  }
  store.bumpRevision();
}

/** Sends the meetings again that Teams was just asked about and does not have. */
export function tryMissingMeetingsAgain(store: StoreDb, askedIds: ReadonlySet<string>): void {
  const missing = readDoubtful(
    store,
    `state = 'failed' AND provider_ref = '${NOT_ARRIVED}' AND kind LIKE 'teams_meeting_%'`,
  );
  for (const row of missing) if (askedIds.has(row.id)) settleMissing(store, row);
}
