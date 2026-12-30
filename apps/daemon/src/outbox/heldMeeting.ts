// @effect-diagnostics globalDate:off
import { hasSentCopy } from "../adapters/mail/mailEnvelopeLookup.ts";
import { settleUncertainMeetings } from "../adapters/teams/teamsMeetingCheck.ts";
import { returnToDraft } from "../store/draftApprovals.ts";
import { CALENDAR_EVENT_KIND, IS_MEETING_SQL, isMailMeeting } from "../store/meetingPayload.ts";
import { requireMeetingSwitches } from "../store/meetingQueue.ts";
import { parseJsonSafe, sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { settleMeetingMail } from "./mailMeetingResult.ts";

const MEETING_FILTER = `id = ? AND ${IS_MEETING_SQL}`;

interface HeldMeeting {
  readonly state: string;
  readonly kind: string;
  readonly account_id: string;
  readonly message_id: string | null;
  /** Whether the calendar was changed and the mail was handed over. */
  readonly has_mail: number;
}

function readHeld(store: StoreDb, outboxId: string): HeldMeeting | undefined {
  return sqlGet<HeldMeeting>(
    store.db,
    `SELECT state, kind, account_id, payload_json ->> '$.messageId' AS message_id,
       payload_json ->> '$.mail' IS NOT NULL AS has_mail
     FROM outbox WHERE ${MEETING_FILTER}`,
    outboxId,
  );
}

/** Has the draft of an event wait again, unless its event may be in the calendar already. */
function returnEventDraft(store: StoreDb, outboxId: string): void {
  const row = sqlGet<{ readonly payload_json: string }>(
    store.db,
    `SELECT payload_json FROM outbox WHERE id = ?`,
    outboxId,
  );
  returnToDraft(store, parseJsonSafe<Record<string, unknown>>(row?.payload_json ?? "", {}));
}

/** Takes something back that did not go out, or that nobody knows about any more. */
export function takeBackMeetingSend(store: StoreDb, outboxId: string): { isTakenBack: boolean } {
  const wasUncertain = readHeld(store, outboxId)?.state === "uncertain";
  const result = store.db
    .prepare(
      `UPDATE outbox SET state = 'cancelled', updated_at = ? WHERE ${MEETING_FILTER}
         AND state IN ('pending_undo', 'staged_no_send', 'failed', 'uncertain')`,
    )
    .run(Date.now(), outboxId);
  if (result.changes > 0 && !wasUncertain) returnEventDraft(store, outboxId);
  if (result.changes > 0) store.bumpRevision();
  return { isTakenBack: result.changes > 0 };
}

/** Looks in Sent for a mail that may have gone out. It only goes again when it is not there. */
function settleUncertainMail(store: StoreDb, outboxId: string, held: HeldMeeting): void {
  if (held.has_mail === 0) {
    throw new Error(
      "Airdust cannot tell whether your calendar saved this. Look in Calendar first.",
    );
  }
  const isFound = hasSentCopy(held.message_id ?? "", held.account_id);
  if (isFound === undefined) {
    throw new Error("Airdust cannot tell whether this was sent. Look in Sent first.");
  }
  const outcome = isFound
    ? `state = 'confirmed', provider_ref = payload_json ->> '$.messageId'`
    : `state = 'failed', payload_json = json_set(payload_json, '$.mayHaveBeenSent', 1)`;
  store.db
    .prepare(`UPDATE outbox SET ${outcome}, updated_at = ? WHERE id = ? AND state = 'uncertain'`)
    .run(Date.now(), outboxId);
  if (isFound) settleMeetingMail(store, outboxId);
  store.bumpRevision();
}

async function settleUncertain(store: StoreDb, outboxId: string, held: HeldMeeting): Promise<void> {
  const isInCalendarFirst = isMailMeeting(held.kind) || held.kind === CALENDAR_EVENT_KIND;
  if (isInCalendarFirst) settleUncertainMail(store, outboxId, held);
  else await settleUncertainMeetings(store);
}

/** Sends something again that certainly did not go out. */
export async function sendMeetingAgain(
  store: StoreDb,
  outboxId: string,
): Promise<{ readonly state: string }> {
  const held = readHeld(store, outboxId);
  if (held?.state === "uncertain") {
    await settleUncertain(store, outboxId, held);
    const state = readHeld(store, outboxId)?.state;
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
         updated_at = ?, payload_json = json_remove(payload_json, '$.sentByAgent')
       WHERE ${MEETING_FILTER} AND state IN ('staged_no_send', 'failed')`,
    )
    .run(now, now, outboxId);
  if (result.changes === 0) throw new Error("This is already being sent or has been sent");
  store.bumpRevision();
  return { state: "pending_undo" };
}
