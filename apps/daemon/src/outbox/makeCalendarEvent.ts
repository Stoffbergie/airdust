// @effect-diagnostics globalDate:off
import * as Schema from "effect/Schema";

import type { CalendarWriteback } from "../adapters/calendar/calendarWriteback.ts";
import { moveAttachedItems } from "../store/CalendarAttachedItems.ts";
import { deleteLocalCalendarEvent } from "../store/CalendarMutations.ts";
import { CALENDAR_EVENT_KIND, CreatePayload } from "../store/meetingPayload.ts";
import { rememberInRow } from "../store/meetingQueue.ts";
import type { StoreDb } from "../store/StoreDb.ts";
import type { ClaimedOutboxRow, OutboxDeliveryOutcome } from "./outboxPolicy.ts";

/** The changes to Apple Calendar that go with an invite. */
export type MeetingCalendar = Pick<CalendarWriteback, "save" | "remove">;

const isCreate = Schema.is(CreatePayload);

export const refuse = (reason: string): OutboxDeliveryOutcome => ({
  status: "failed",
  reason: `error:${reason}`,
});

const CLEAR_CALENDAR_REFUSALS = new Set([
  "calendar_permission_denied",
  "calendar_access_not_asked",
  "calendar_not_writable",
  "event_not_found",
]);

const describeError = (error: unknown): string =>
  error instanceof Error && typeof error.cause === "string" ? error.cause : "";

export const describeCalendarError = (error: unknown): OutboxDeliveryOutcome =>
  CLEAR_CALENDAR_REFUSALS.has(describeError(error))
    ? refuse("calendar")
    : { status: "uncertain", reason: "error:calendar" };

function finishSavedLocal(
  store: StoreDb,
  row: ClaimedOutboxRow,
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
  try {
    const saved = await calendar.save({
      accountId: meeting.calendarAccountId,
      title,
      startAt,
      endAt,
      isAllDay,
      locationName,
      description,
      reminderMinutes,
    });
    if (saved.eventId === undefined && saved.icalUid === undefined) {
      return { status: "uncertain", reason: "error:calendar" };
    }
    return finishSavedLocal(store, row, saved, meeting.replacesEventId);
  } catch (error) {
    return describeCalendarError(error);
  }
}

/** Whether a row only adds an event, with nobody to invite. */
export const isCalendarEvent = ({ kind }: ClaimedOutboxRow): boolean =>
  kind === CALENDAR_EVENT_KIND;

/** Adds an event that nobody is invited to, so there is nothing to send after it. */
export async function addToCalendar(
  store: StoreDb,
  row: ClaimedOutboxRow,
  calendar: MeetingCalendar | undefined,
): Promise<OutboxDeliveryOutcome> {
  if (!store.safety.allowCalendarChanges) return refuse("calendar_changes_off");
  if (calendar === undefined) return refuse("calendar");
  if (!isCreate(row.payload)) return refuse("refused");
  const event = await makeEvent(store, row, { payload: row.payload, calendar });
  return "status" in event ? event : { status: "confirmed", providerRef: "calendar" };
}
