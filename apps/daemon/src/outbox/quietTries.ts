// @effect-diagnostics globalDate:off
import { parseJsonSafe, sqlAll } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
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

/** SQL for the payload of a message that was tried once more. */
export const COUNT_TRY_SQL = `json_set(payload_json, '$.tries', ${TRIES_SQL} + 1)`;

/** SQL for the payload of a message that Airdust never sends again by itself. */
export const NO_MORE_TRIES_SQL = `json_set(payload_json, '$.tries', ${String(MAX_TRIES)})`;

/**
 * Queues a message again that failed in a way that can pass, and returns whether it did. Its time
 * in the conversation stays the same.
 */
export function tryAgainSoon(
  store: StoreDb,
  { id }: Pick<ClaimedOutboxRow, "id">,
  reason: string,
): boolean {
  if (!store.allowSend || !PASSING_FAILURES.has(reason)) return false;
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

/**
 * WhatsApp can still send what it was given later, so there only the person sends it again. Once
 * the person decided about a message in doubt, Airdust only looks for it.
 */
function canGoAgain(store: StoreDb, row: DoubtfulRow, nowMs: number): boolean {
  const { tries, triedAt, mayHaveBeenSent } = row.payload;
  const lastTryAt = typeof triedAt === "number" ? triedAt : row.updated_at;
  return (
    store.allowSend &&
    !row.account_id.startsWith("whatsapp:") &&
    mayHaveBeenSent !== 1 &&
    Number(tries ?? 0) < MAX_TRIES &&
    nowMs - lastTryAt < TRY_AGAIN_WITHIN_MS
  );
}

/**
 * Decides about a message that was looked for and is missing: it goes out again at once, or says
 * that it was not sent. Does nothing when it changed since it was looked for.
 */
export function settleMissing(store: StoreDb, row: DoubtfulRow): void {
  const now = Date.now();
  const goesAgain = canGoAgain(store, row, now);
  if (!goesAgain && row.state === "failed") return;
  const outcome = goesAgain
    ? `state = 'pending_undo', provider_ref = NULL, send_at = ?1,
       payload_json = json_set(payload_json, '$.wasInDoubt', 1)`
    : `state = 'failed', provider_ref = '${NOT_ARRIVED}',
       payload_json = json_remove(payload_json, '$.mayHaveBeenSent')`;
  const settled = store.db
    .prepare(
      `UPDATE outbox SET ${outcome}, updated_at = ?1
       WHERE id = ?2 AND state = ?3 AND updated_at = ?4`,
    )
    .run(now, row.id, row.state, row.updated_at);
  if (settled.changes > 0) store.bumpRevision();
}

/** Sends the meetings again that Teams was asked about and does not have. */
export function tryMissingMeetingsAgain(store: StoreDb): void {
  const missing = readDoubtful(
    store,
    `state = 'failed' AND provider_ref = '${NOT_ARRIVED}' AND kind LIKE 'teams_meeting_%'
       AND ${TRIES_SQL} > 0`,
  );
  for (const row of missing) settleMissing(store, row);
}
