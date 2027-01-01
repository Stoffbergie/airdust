// @effect-diagnostics globalDate:off
import * as Schema from "effect/Schema";

import { KnownFailure } from "@airdust/shared/app/knownFailure";

import { sqlAll, sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { moveAttachedItems } from "../../calendar/store/CalendarAttachedItems.ts";
import { deleteLocalCalendarEvent } from "../../calendar/store/CalendarMutations.ts";
import { findStoredEvent } from "../../calendar/store/CalendarQueries.ts";
import { forgetMailMeeting } from "../../calendar/store/MailMeetings.ts";
import {
  CALENDAR_ANSWER_KIND,
  CALENDAR_CHANGE_KIND,
  CreatePayload,
  END_OF_DAY_MARGIN_MS,
  isAnswer,
  isChange,
  isOnlyForCalendar,
  MAIL_MEETING_KINDS,
} from "../../calendar/store/meetingPayload.ts";
import { rememberInRow } from "../../calendar/store/meetingQueue.ts";
import type { CalendarWriter } from "../../calendarApp.ts";
import type { ClaimedOutboxRow, OutboxDeliveryOutcome } from "../outboxPolicy.ts";
import { findRefusal } from "../sendPermission.ts";
import { answerInCalendar } from "./answerInCalendar.ts";
import { describeCalendarError, refuse } from "./calendarOutcome.ts";
import { findChangeObstacle, findChangeTarget } from "./changeCalendarEvent.ts";

/** The changes to Apple Calendar that go with an invite. */
export type MeetingCalendar = Pick<CalendarWriter, "save" | "remove" | "answer">;

const isCreate = Schema.is(CreatePayload);

/** How long a cancelled event is still tried to be taken out of the calendar. */
const REMOVE_WITHIN_MS = 2 * 86_400_000;

/** Remembers that the calendar has the event, so that it is never made a second time. */
export function finishSavedLocal(
  store: StoreDb,
  row: Pick<ClaimedOutboxRow, "id" | "payload">,
  saved: { readonly eventId?: string | undefined; readonly icalUid?: string | undefined },
  replacesEventId: string | undefined,
): { readonly made: { readonly icalUid?: string | undefined }; readonly eventId: string } {
  const made = saved.icalUid ? { icalUid: saved.icalUid } : {};
  const originalId = (row.payload as { readonly target: { readonly eventId: string } }).target
    .eventId;
  const eventId = saved.eventId ?? originalId;
  rememberInRow(store, row.id, "made", made);
  rememberInRow(store, row.id, "target.eventId", eventId);
  if (made.icalUid) moveAttachedItems(store.db, originalId, made.icalUid);
  if (replacesEventId?.startsWith("ev-local-")) deleteLocalCalendarEvent(store, replacesEventId);
  return { made, eventId };
}

/** Finds events in the calendar with the title and times of a new one. */
export function findLookalikes(
  store: StoreDb,
  { calendarAccountId, title, startAt, endAt }: CreatePayload["meeting"],
): Array<{ readonly eventId: string; readonly icalUid: string; readonly changedAt: number }> {
  return sqlAll(
    store.db,
    `SELECT id AS eventId, ical_uid AS icalUid, coalesce(changed_at, 0) AS changedAt
     FROM calendar_events
     WHERE account_id = ? AND title = ? AND start_at = ? AND abs(end_at - ?) <= ?`,
    calendarAccountId,
    title.trim(),
    startAt,
    endAt,
    END_OF_DAY_MARGIN_MS,
  );
}

/** Makes the event in the calendar, once, also when it is tried again. */
export async function makeEvent(
  store: StoreDb,
  row: ClaimedOutboxRow,
  { payload, calendar }: { readonly payload: CreatePayload; readonly calendar: MeetingCalendar },
): Promise<ReturnType<typeof finishSavedLocal> | OutboxDeliveryOutcome> {
  const { meeting, made, target } = payload;
  if (meeting.endAt < Date.now()) return refuse("over");
  if (made !== undefined) return { made, eventId: target.eventId };
  const { title, startAt, endAt, isAllDay, locationName, description, reminderMinutes } = meeting;
  const event = {
    accountId: meeting.calendarAccountId,
    title,
    startAt,
    endAt,
    isAllDay,
    locationName,
    description,
    reminderMinutes,
  };
  let refusal: string | undefined;
  const beforeSaving = () => {
    refusal = store.allowSend ? findRefusal(store, row) : "error:sending_off";
    if (!store.safety.allowCalendarChanges) refusal = "error:calendar_changes_off";
    if (meeting.endAt < Date.now()) refusal = "error:over";
    if (refusal !== undefined) throw new KnownFailure("This may not be added any more");
    const lookalikeIds = findLookalikes(store, meeting).map(({ eventId }) => eventId);
    rememberInRow(store, row.id, "lookalikeIds", lookalikeIds);
  };
  try {
    const saved = await calendar.save(event, beforeSaving);
    if (saved.eventId === undefined && saved.icalUid === undefined) {
      return { status: "uncertain", reason: "error:calendar" };
    }
    return finishSavedLocal(store, row, saved, meeting.replacesEventId);
  } catch (error) {
    if (refusal !== undefined) return { status: "failed", reason: refusal };
    return describeCalendarError(error);
  }
}

/** Whether a row only goes to the calendar, with nobody for Airdust to tell. */
export const isCalendarEvent = ({ kind }: ClaimedOutboxRow): boolean => isOnlyForCalendar(kind);

/** Changes the event in the calendar, unless that was forbidden while it waited. */
async function changeInCalendar(
  store: StoreDb,
  row: ClaimedOutboxRow,
  calendar: MeetingCalendar,
): Promise<OutboxDeliveryOutcome> {
  const { accountId, payload } = row;
  if (!isChange(payload)) return refuse("refused");
  const eventId = findChangeTarget(store, payload, accountId);
  const { title, startAt, endAt, isAllDay, locationName, description } = payload.change;
  let refusal: string | undefined;
  const beforeSaving = () => {
    refusal = store.allowSend ? findRefusal(store, row) : "error:sending_off";
    if (!store.safety.allowCalendarChanges) refusal = "error:calendar_changes_off";
    refusal ??= findChangeObstacle(store, payload, { accountId, eventId });
    if (refusal !== undefined) throw new KnownFailure("This may not be changed any more");
  };
  try {
    const saved = await calendar.save(
      { id: eventId, title, startAt, endAt, isAllDay, locationName, description },
      beforeSaving,
    );
    rememberInRow(store, row.id, "made", {});
    rememberInRow(store, row.id, "target.eventId", saved.eventId ?? eventId);
    return { status: "confirmed", providerRef: "calendar" };
  } catch (error) {
    if (refusal !== undefined) return { status: "failed", reason: refusal };
    return describeCalendarError(error);
  }
}

/**
 * Whether Teams does not have the invite of a plain answer. An address with Teams can have a Google
 * calendar as well, which then takes the answer.
 */
export function isLeftToCalendar(row: ClaimedOutboxRow, sent: OutboxDeliveryOutcome): boolean {
  if (sent.status !== "failed" || sent.reason !== "error:not_found") return false;
  const { payload } = row;
  return isAnswer(payload) && payload.proposed === undefined && payload.comment === "";
}

/** Gives an answer to the calendar the invite is in. */
export async function saveAnswer(
  store: StoreDb,
  row: ClaimedOutboxRow,
  calendar: MeetingCalendar | undefined,
): Promise<OutboxDeliveryOutcome> {
  return calendar === undefined ? refuse("not_found") : answerInCalendar(store, row, calendar);
}

/** Saves what only the calendar has to know, so there is nothing to send after it. */
export async function saveInCalendar(
  store: StoreDb,
  row: ClaimedOutboxRow,
  calendar: MeetingCalendar | undefined,
): Promise<OutboxDeliveryOutcome> {
  if (!store.safety.allowCalendarChanges) return refuse("calendar_changes_off");
  if (calendar === undefined) return refuse("calendar");
  if (row.kind === CALENDAR_ANSWER_KIND) return answerInCalendar(store, row, calendar);
  if (row.kind === CALENDAR_CHANGE_KIND) return changeInCalendar(store, row, calendar);
  if (!isCreate(row.payload)) return refuse("refused");
  const event = await makeEvent(store, row, { payload: row.payload, calendar });
  return "status" in event ? event : { status: "confirmed", providerRef: "calendar" };
}

function findEventIdToRemove(
  store: StoreDb,
  row: {
    readonly eventId: string;
    readonly calendarAccountId: string | null;
    readonly eventUid: string | null;
  },
): string | undefined {
  if (findStoredEvent(store.db, row.eventId) !== undefined) return row.eventId;
  if (!row.calendarAccountId || !row.eventUid) return undefined;
  return sqlGet<{ readonly id: string }>(
    store.db,
    `SELECT id FROM calendar_events
     WHERE account_id = ?
       AND (lower(ical_uid) = lower(?) OR instr(lower(ical_uid) || '/rid=', lower(?) || '/rid=') = 1)
     LIMIT 1`,
    row.calendarAccountId,
    row.eventUid,
    row.eventUid,
  )?.id;
}

/** Takes events out of the calendar once the people in them were told that they are off. */
export async function removeCancelledEvents(
  store: StoreDb,
  calendar: MeetingCalendar | undefined,
): Promise<void> {
  if (calendar === undefined || !store.safety.allowCalendarChanges) return;
  const cancelled = sqlAll<{
    readonly id: string;
    readonly eventId: string;
    readonly inviteUid: string | null;
    readonly calendarAccountId: string | null;
    readonly eventUid: string | null;
  }>(
    store.db,
    `SELECT id, payload_json ->> '$.target.eventId' AS eventId,
       payload_json ->> '$.mail.inviteUid' AS inviteUid,
       coalesce(
         payload_json ->> '$.mail.calendarAccountId',
         payload_json ->> '$.target.calendarAccountId'
       ) AS calendarAccountId,
       coalesce(
         payload_json ->> '$.mail.eventUid',
         payload_json ->> '$.target.seriesUid',
         payload_json ->> '$.target.icalUid'
       ) AS eventUid
     FROM outbox
     WHERE kind = ? AND state = 'confirmed' AND updated_at > ?
       AND payload_json ->> '$.isRemoved' IS NULL`,
    MAIL_MEETING_KINDS.cancel,
    Date.now() - REMOVE_WITHIN_MS,
  );
  for (const row of cancelled) {
    const targetId = findEventIdToRemove(store, row);
    if (targetId !== undefined) {
      await calendar.remove(targetId).catch(() => undefined);
    }
    if (findEventIdToRemove(store, row) !== undefined) continue;
    forgetMailMeeting(store.db, row.inviteUid ?? "");
    rememberInRow(store, row.id, "isRemoved", true);
    store.bumpRevision();
  }
}
