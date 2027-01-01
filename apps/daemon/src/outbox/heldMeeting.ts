import * as Schema from "effect/Schema";

// @effect-diagnostics globalDate:off
import { KnownFailure } from "@airdust/shared/knownFailure";

import { hasSentCopy } from "../adapters/mail/mailEnvelopeLookup.ts";
import { settleUncertainMeetings } from "../adapters/teams/teamsMeetingCheck.ts";
import { returnToDraft } from "../store/draftApprovals.ts";
import {
  CALENDAR_ANSWER_KIND,
  CALENDAR_CHANGE_KIND,
  CreatePayload,
  IS_MEETING_SQL,
  isMailMeeting,
  isOnlyForCalendar,
  MAIL_MEETING_KINDS,
} from "../store/meetingPayload.ts";
import { requireMeetingSwitches } from "../store/meetingQueue.ts";
import { parseJsonSafe, sqlGet } from "../store/queryRows.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import { settleUncertainAnswer } from "./answerInCalendar.ts";
import { settleUncertainChange } from "./changeCalendarEvent.ts";
import { settleMeetingMail } from "./mailMeetingResult.ts";
import { findLookalikes, finishSavedLocal } from "./makeCalendarEvent.ts";

const isCreate = Schema.is(CreatePayload);

const LOOK_IN_CALENDAR =
  "Airdust cannot tell yet whether your calendar has this. Look in Calendar, and add it there if it is missing.";

const MEETING_FILTER = `id = ? AND ${IS_MEETING_SQL}`;

interface HeldMeeting {
  readonly state: string;
  readonly kind: string;
  readonly account_id: string;
  readonly message_id: string | null;
  /** Whether the calendar was changed and the mail was handed over. */
  readonly has_mail: number;
  readonly created_at: number;
  readonly payload_json: string;
}

function readHeld(store: StoreDb, outboxId: string): HeldMeeting | undefined {
  return sqlGet<HeldMeeting>(
    store.db,
    `SELECT state, kind, account_id, created_at, payload_json, payload_json ->> '$.messageId' AS message_id,
       payload_json ->> '$.mail' IS NOT NULL AS has_mail
     FROM outbox WHERE ${MEETING_FILTER}`,
    outboxId,
  );
}

/**
 * Takes something back that did not go out, or that nobody knows about any more. What may have gone
 * out is remembered as such, so that its draft can never make it a second time.
 */
export function takeBackMeetingSend(store: StoreDb, outboxId: string): { isTakenBack: boolean } {
  const isTakenBack = store.transaction(() => {
    const held = readHeld(store, outboxId);
    const result = store.db
      .prepare(
        `UPDATE outbox SET state = 'cancelled', updated_at = ?, payload_json = CASE
           WHEN state = 'uncertain' THEN json_set(payload_json, '$.heldAs', 'uncertain')
           ELSE payload_json END
         WHERE ${MEETING_FILTER}
           AND state IN ('pending_undo', 'staged_no_send', 'failed', 'uncertain')`,
      )
      .run(Date.now(), outboxId);
    if (held === undefined || result.changes === 0) return false;
    returnToDraft(store, parseJsonSafe<Record<string, unknown>>(held.payload_json, {}));
    return true;
  });
  if (isTakenBack) store.bumpRevision();
  return { isTakenBack };
}

/**
 * Looks for a new event that the calendar may have saved. Once it is there, only its invites are
 * left to send, and nothing when nobody is invited.
 */
function settleUncertainEvent(store: StoreDb, outboxId: string, held: HeldMeeting): void {
  const payload = parseJsonSafe<Record<string, unknown>>(held.payload_json, {});
  if (held.kind === CALENDAR_ANSWER_KIND) {
    settleUncertainAnswer(store, { id: outboxId, accountId: held.account_id }, payload);
    return;
  }
  const isToldByMail = held.kind === MAIL_MEETING_KINDS.change;
  if (held.kind === CALENDAR_CHANGE_KIND || isToldByMail) {
    const change = { id: outboxId, accountId: held.account_id, isToldByMail };
    settleUncertainChange(store, change, payload);
    return;
  }
  if (!isCreate(payload)) {
    throw new KnownFailure(
      "Airdust cannot tell whether your calendar saved this. Look in Calendar first.",
    );
  }
  if (payload.made === undefined) {
    const { meeting, lookalikeIds = [] } = payload;
    const [copy, ...others] = findLookalikes(store, meeting).filter(
      ({ eventId, changedAt }) => changedAt >= held.created_at && !lookalikeIds.includes(eventId),
    );
    if (copy === undefined || others.length > 0) throw new KnownFailure(LOOK_IN_CALENDAR);
    finishSavedLocal(store, { id: outboxId, payload }, copy, meeting.replacesEventId);
  }
  const state = isOnlyForCalendar(held.kind) ? "confirmed" : "failed";
  store.db
    .prepare(
      `UPDATE outbox SET state = ?, provider_ref = NULL, updated_at = ?
       WHERE id = ? AND state = 'uncertain'`,
    )
    .run(state, Date.now(), outboxId);
  store.bumpRevision();
}

/**
 * Looks in the calendar for something that is in doubt. It counts as failed when the calendar does
 * not have it, or still has to send its invites, and stays in doubt when the calendar cannot tell.
 */
export function settleDoubtfulEvent(store: StoreDb, outboxId: string): void {
  const held = readHeld(store, outboxId);
  if (held?.state !== "uncertain") return;
  try {
    store.transaction(() => settleUncertainEvent(store, outboxId, held));
  } catch (err) {
    if (!(err instanceof KnownFailure)) throw err;
  }
}

/** Looks in Sent for a mail that may have gone out. It only goes again when it is not there. */
function settleUncertainMail(store: StoreDb, outboxId: string, held: HeldMeeting): void {
  const isFound = hasSentCopy(held.message_id ?? "", held.account_id);
  if (isFound === undefined) {
    throw new KnownFailure("Airdust cannot tell whether this was sent. Look in Sent first.");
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
  const isInCalendarFirst = isMailMeeting(held.kind) || isOnlyForCalendar(held.kind);
  if (!isInCalendarFirst) await settleUncertainMeetings(store);
  else if (held.has_mail === 0) settleUncertainEvent(store, outboxId, held);
  else settleUncertainMail(store, outboxId, held);
}

/** Finds out how something ended, and returns its state. Refuses when nobody can tell yet. */
async function settleOrRefuse(
  store: StoreDb,
  outboxId: string,
  held: HeldMeeting,
): Promise<string> {
  await settleUncertain(store, outboxId, held);
  const state = readHeld(store, outboxId)?.state ?? "cancelled";
  if (state === "uncertain") {
    throw new KnownFailure("Airdust cannot tell yet whether Teams took this. Look in Teams first.");
  }
  return state;
}

/**
 * Looks whether an event was made that nobody is sure of, and sends nothing. Returns nothing when
 * there is no such doubt.
 */
export async function checkUncertainEvent(
  store: StoreDb,
  outboxId: string,
): Promise<{ readonly state: string } | undefined> {
  const held = readHeld(store, outboxId);
  if (held?.state !== "uncertain") return undefined;
  if (parseJsonSafe<Record<string, unknown>>(held.payload_json, {})["made"] !== undefined) {
    return undefined;
  }
  return { state: await settleOrRefuse(store, outboxId, held) };
}

/**
 * Sends something again that certainly did not go out. When that is only found out now for an event
 * that nobody else is in, the person decides first.
 */
export async function sendMeetingAgain(
  store: StoreDb,
  outboxId: string,
): Promise<{ readonly state: string }> {
  const held = readHeld(store, outboxId);
  if (held?.state === "uncertain") {
    const state = await settleOrRefuse(store, outboxId, held);
    if (state === "confirmed" || isOnlyForCalendar(held.kind)) return { state };
  }
  requireMeetingSwitches(store);
  const now = Date.now();
  const result = store.db
    .prepare(
      `UPDATE outbox SET state = 'pending_undo', provider_ref = NULL, send_at = NULL, created_at = ?,
         updated_at = ?, payload_json = json_remove(payload_json, '$.sentByAgent', '$.tries')
       WHERE ${MEETING_FILTER} AND state IN ('staged_no_send', 'failed')`,
    )
    .run(now, now, outboxId);
  if (result.changes === 0) throw new KnownFailure("This is already being sent or has been sent");
  store.bumpRevision();
  return { state: "pending_undo" };
}
