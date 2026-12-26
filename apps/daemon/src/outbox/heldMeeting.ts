// @effect-diagnostics globalDate:off
import { settleUncertainMeetings } from "../adapters/teams/teamsMeetingCheck.ts";
import { requireMeetingSwitches } from "../store/MeetingMutations.ts";
import { sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";

const MEETING_FILTER = `id = ? AND kind LIKE 'teams_meeting_%'`;

function readState(store: StoreDb, outboxId: string): string | undefined {
  return sqlGet<{ readonly state: string }>(
    store.db,
    `SELECT state FROM outbox WHERE ${MEETING_FILTER}`,
    outboxId,
  )?.state;
}

/** Takes something back that did not go out, or that nobody knows about any more. */
export function takeBackMeetingSend(store: StoreDb, outboxId: string): { isTakenBack: boolean } {
  const result = store.db
    .prepare(
      `UPDATE outbox SET state = 'cancelled', updated_at = ? WHERE ${MEETING_FILTER}
         AND state IN ('pending_undo', 'staged_no_send', 'failed', 'uncertain')`,
    )
    .run(Date.now(), outboxId);
  if (result.changes > 0) store.bumpRevision();
  return { isTakenBack: result.changes > 0 };
}

/** Sends something again that Teams certainly did not take. */
export async function sendMeetingAgain(
  store: StoreDb,
  outboxId: string,
): Promise<{ readonly state: string }> {
  if (readState(store, outboxId) === "uncertain") {
    await settleUncertainMeetings(store);
    const state = readState(store, outboxId);
    if (state === "confirmed") return { state };
    if (state === "uncertain") {
      throw new Error("Airdust cannot tell yet whether Teams took this. Look in Teams first.");
    }
  }
  requireMeetingSwitches(store);
  const now = Date.now();
  const result = store.db
    .prepare(
      `UPDATE outbox SET state = 'pending_undo', provider_ref = NULL, send_at = NULL, created_at = ?,
         updated_at = ?
       WHERE ${MEETING_FILTER} AND state IN ('staged_no_send', 'failed')`,
    )
    .run(now, now, outboxId);
  if (result.changes === 0) throw new Error("This is already being sent or has been sent");
  store.bumpRevision();
  return { state: "pending_undo" };
}
