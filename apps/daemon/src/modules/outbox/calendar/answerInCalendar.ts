// @effect-diagnostics globalDate:off
import { KnownFailure } from "@airdust/shared/app/knownFailure";
import { isAnswerUnknown } from "@airdust/shared/calendar/ownAnswer";

import type { StoreDb } from "../../../store/StoreDb.ts";
import {
  findCurrentEventId,
  findStoredEvent,
  queryCalendarEvent,
} from "../../calendar/store/CalendarQueries.ts";
import { isAnswer } from "../../calendar/store/meetingPayload.ts";
import type { CalendarWriter } from "../../calendarApp.ts";
import type { ClaimedOutboxRow, OutboxDeliveryOutcome } from "../outboxPolicy.ts";
import { findRefusal } from "../sendPermission.ts";
import { describeCalendarError, refuse } from "./calendarOutcome.ts";

/** Answers an invite in its calendar, unless that was forbidden or is too late by now. */
export async function answerInCalendar(
  store: StoreDb,
  row: ClaimedOutboxRow,
  calendar: Pick<CalendarWriter, "answer">,
): Promise<OutboxDeliveryOutcome> {
  const { payload } = row;
  if (!isAnswer(payload)) return refuse("refused");
  const { target, answer, isForSeries = false } = payload;
  const accountId = target.calendarAccountId ?? row.accountId;
  const eventId = findCurrentEventId(store.db, accountId, target.eventId);
  let refusal: string | undefined;
  const beforeSaving = () => {
    refusal = store.allowSend ? findRefusal(store, row) : "error:sending_off";
    if (!store.safety.allowCalendarChanges) refusal = "error:calendar_changes_off";
    const event = findStoredEvent(store.db, eventId);
    const isThere = event?.account_id === accountId && event.is_cancelled === 0;
    if (event === undefined || !isThere) refusal = "error:gone";
    else if (event.end_at < Date.now()) refusal = "error:over";
    if (refusal !== undefined) throw new KnownFailure("This may not be answered any more");
  };
  try {
    await calendar.answer({ eventId, answer, isForSeries }, beforeSaving);
    return { status: "confirmed", providerRef: "calendar" };
  } catch (error) {
    if (refusal !== undefined) return { status: "failed", reason: refusal };
    return describeCalendarError(error);
  }
}

/** Looks whether the calendar took an answer after all. It can be given again when it did not. */
export function settleUncertainAnswer(
  store: StoreDb,
  held: { readonly id: string; readonly accountId: string },
  payload: Record<string, unknown>,
): void {
  if (!isAnswer(payload)) throw new KnownFailure("This answer can no longer be read");
  const eventId = findCurrentEventId(store.db, held.accountId, payload.target.eventId);
  const event = queryCalendarEvent(store.db, { id: eventId, nowMs: Date.now(), useUtc: true });
  const isThere = event?.rsvpStatus === payload.answer && !isAnswerUnknown(event);
  store.db
    .prepare(`UPDATE outbox SET state = ?, provider_ref = ? WHERE id = ? AND state = 'uncertain'`)
    .run(isThere ? "confirmed" : "failed", isThere ? "calendar" : "error:calendar", held.id);
  store.bumpRevision();
}
