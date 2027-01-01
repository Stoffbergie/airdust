// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import * as Schema from "effect/Schema";

import type { CalendarAttendeeView, MeetingPerson } from "@airdust/contracts";
import { buildSenderVisual } from "@airdust/shared/senderVisual";

import { classifyCalendarTone } from "../adapters/calendar/eventKitProjection.ts";
import type { CalendarRowSql } from "./CalendarQueries.ts";
import { loadMailGuests } from "./mailMeetingOverlay.ts";
import {
  type AnswerPayload,
  CancelPayload,
  CATCH_UP_MS,
  type ChangePayload,
  CreatePayload,
  isAnswer,
  isChange,
  isChangedOccurrence,
  isMove,
  MAIL_MEETING_KINDS,
  MEETING_KINDS,
  NEW_EVENT_KINDS_SQL,
  NEW_MEETING_PREFIX,
  readSeriesUid,
  toSeriesUid,
} from "./meetingPayload.ts";
import { parseJsonSafe, sqlAll, sqlGet } from "./queryRows.ts";

const isCancel = Schema.is(CancelPayload);
const isCreate = Schema.is(CreatePayload);

/**
 * Whether Apple Calendar has, or once had, the new meeting of an outbox row. It can be moved there,
 * so the id of Teams counts at any time. Another meeting can have the same title and time, so those
 * only count when Teams gave no id.
 */
const HAS_ARRIVED_SQL = `(payload_json ->> '$.hasArrived' IS NOT NULL OR EXISTS (
  SELECT 1 FROM calendar_events copy
  WHERE copy.account_id = payload_json ->> '$.meeting.calendarAccountId' AND CASE
    WHEN payload_json ->> '$.made.icalUid' IS NULL
    THEN copy.start_at = payload_json ->> '$.meeting.startAt'
      AND copy.title = payload_json ->> '$.meeting.title'
    ELSE lower(copy.ical_uid) = lower(payload_json ->> '$.made.icalUid')
  END))`;

const IS_NEW_SQL = `kind IN (${NEW_EVENT_KINDS_SQL})`;
/** What shows in the calendar for `CATCH_UP_MS` after it went out, as if Apple Calendar had it. */
const IS_SHOWN_AHEAD_SQL = `(kind LIKE 'teams_meeting_%'
  OR kind = '${MAIL_MEETING_KINDS.cancel}' OR ${IS_NEW_SQL})`;

interface SentRow {
  readonly id: string;
  readonly kind: string;
  readonly state: string;
  readonly payload_json: string;
  readonly updated_at: number;
}

interface CalendarAccountRow {
  readonly display_name: string;
  readonly label: string;
  readonly address: string;
  readonly is_personal: number;
}

/** What Teams took lately, for as long as Apple Calendar still shows how it was before. */
export interface MeetingOverlay {
  readonly apply: (row: CalendarRowSql) => CalendarRowSql | undefined;
  readonly newMeetings: ReadonlyArray<CalendarRowSql>;
  /** Events that now start or end at another time than the store says. */
  readonly movedIds: ReadonlyArray<string>;
  readonly hasAnswers: boolean;
}

/** A change that went out by mail is in the calendar already, so only the others count. */
function listSent(db: DatabaseSync): Array<SentRow> {
  return sqlAll<SentRow>(
    db,
    `SELECT id, kind, state, payload_json, updated_at FROM outbox
     WHERE ${IS_SHOWN_AHEAD_SQL} AND (
       state IN ('confirmed', 'uncertain') AND updated_at > ? AND NOT (${IS_NEW_SQL} AND ${HAS_ARRIVED_SQL})
       OR ${IS_NEW_SQL} AND state NOT IN ('confirmed', 'cancelled')
         AND NOT (payload_json ->> '$.made.icalUid' IS NOT NULL AND ${HAS_ARRIVED_SQL})
     ) ORDER BY created_at, rowid`,
    Date.now() - CATCH_UP_MS,
  );
}

/** Until when the events read now stay as they are, without a change to the store. */
export function readNextOverlayExpiryMs(db: DatabaseSync, nowMs: number): number {
  const oldest = sqlGet<{ readonly updated_at: number | null }>(
    db,
    `SELECT min(updated_at) AS updated_at FROM outbox
     WHERE ${IS_SHOWN_AHEAD_SQL} AND state IN ('confirmed', 'uncertain') AND updated_at > ?`,
    nowMs - CATCH_UP_MS,
  );
  const at = oldest?.updated_at;
  return at === undefined || at === null ? Infinity : at + CATCH_UP_MS;
}

/**
 * Keeps which new meetings Apple Calendar knows. Call it before events change or go, so that one
 * that is cancelled later does not come back.
 */
export function rememberArrivedMeetings(db: DatabaseSync): void {
  db.prepare(
    `UPDATE outbox SET payload_json = json_set(payload_json, '$.hasArrived', json('true'))
     WHERE ${IS_NEW_SQL} AND state = 'confirmed' AND updated_at > ? AND ${HAS_ARRIVED_SQL}`,
  ).run(Date.now() - CATCH_UP_MS);
}

function updateOwnResponse(attendeesJson: string, answer: AnswerPayload["answer"]): string {
  const attendees = parseJsonSafe<Array<CalendarAttendeeView>>(attendeesJson, []);
  if (!attendees.some(({ role }) => role === "You")) return attendeesJson;
  return JSON.stringify(
    attendees.map((person) =>
      person.role === "You" ? { ...person, responseStatus: answer } : person,
    ),
  );
}

/** The answer to one date also counts when an answer to its whole series left just before it. */
function applyAnswer(
  row: CalendarRowSql,
  stored: CalendarRowSql,
  { target, answer, isForSeries }: AnswerPayload,
): CalendarRowSql {
  const isSameTime = row.id === target.eventId && row.changed_at === target.changedAt;
  const isInSeries =
    isForSeries === true &&
    row.account_id === target.calendarAccountId &&
    !isChangedOccurrence(row.ical_uid) &&
    toSeriesUid(row.ical_uid) === readSeriesUid(target);
  const isAsBefore = row.rsvp_status === target.rsvpStatus;
  const isUnheard = isSameTime && (isAsBefore || stored.rsvp_status === target.rsvpStatus);
  return isUnheard || (isInSeries && isAsBefore)
    ? {
        ...row,
        rsvp_status: answer,
        attendees_json: updateOwnResponse(row.attendees_json, answer),
      }
    : row;
}

function describePeople(
  people: ReadonlyArray<MeetingPerson>,
  known: ReadonlyArray<CalendarAttendeeView> = [],
): string {
  const isInvited = (email: string) =>
    people.some((person) => person.email.toLowerCase() === email.toLowerCase());
  const staying = known.filter(({ role, email }) => role !== undefined || isInvited(email));
  const added = people.filter(
    (person) => !staying.some(({ email }) => email.toLowerCase() === person.email.toLowerCase()),
  );
  const invited = added.map(({ name, email, isRoom }) => ({
    name,
    email,
    ...(isRoom === true ? { role: "Room" } : {}),
    ...buildSenderVisual(name),
    responseStatus: "pending",
  }));
  return JSON.stringify([...staying, ...invited]);
}

function changePeople(before: string, { people, releasedRooms = [] }: ChangePayload["change"]) {
  const released = new Set(releasedRooms.map((email) => email.toLowerCase()));
  const staying = parseJsonSafe<Array<CalendarAttendeeView>>(before, []).filter(
    ({ role, email }) => role !== "Room" || !released.has(email.toLowerCase()),
  );
  return people === undefined ? JSON.stringify(staying) : describePeople(people, staying);
}

function applyChange(row: CalendarRowSql, { target, change }: ChangePayload): CalendarRowSql {
  if (row.id !== target.eventId || row.changed_at !== target.changedAt) return row;
  return {
    ...row,
    title: change.title ?? row.title,
    start_at: change.startAt ?? row.start_at,
    end_at: change.endAt ?? row.end_at,
    is_all_day: change.isAllDay === undefined ? row.is_all_day : Number(change.isAllDay),
    reminder_minutes:
      change.reminderMinutes === undefined ? row.reminder_minutes : change.reminderMinutes,
    location_name: change.locationName ?? row.location_name,
    description: change.description ?? row.description,
    attendees_json: changePeople(row.attendees_json, change),
  };
}

function applySent(
  row: CalendarRowSql,
  stored: CalendarRowSql,
  payload: unknown,
): CalendarRowSql | undefined {
  if (isAnswer(payload)) return applyAnswer(row, stored, payload);
  if (isChange(payload)) return applyChange(row, payload);
  const isGone =
    isCancel(payload) &&
    row.id === payload.target.eventId &&
    row.changed_at === payload.target.changedAt;
  return isGone ? undefined : row;
}

/** The colour group that Apple Calendar will give the events of this calendar. */
function readCalendarTone(calendarAccountId: string, calendar: CalendarAccountRow | undefined) {
  if (calendar === undefined) return "work";
  if (calendar.is_personal === 1) return "personal";
  return classifyCalendarTone({
    accountId: calendarAccountId,
    calendarId: calendar.address,
    calendarTitle: calendar.display_name,
    sourceTitle: calendar.label,
  });
}

function describeNewMeeting(
  db: DatabaseSync,
  sent: SentRow,
  payload: CreatePayload,
): CalendarRowSql {
  const { meeting, made, target } = payload;
  const calendar = sqlGet<CalendarAccountRow>(
    db,
    `SELECT display_name, label, address, is_personal FROM accounts WHERE id = ?`,
    meeting.calendarAccountId,
  );
  const teams = sqlGet<{ readonly address: string }>(
    db,
    `SELECT a.address FROM outbox o JOIN accounts a ON a.id = o.account_id
     WHERE o.id = ? AND a.source <> 'calendar'`,
    sent.id,
  );
  return {
    id: target.eventId,
    account_id: meeting.calendarAccountId,
    calendar_id: readCalendarTone(meeting.calendarAccountId, calendar),
    calendar_label: calendar?.display_name ?? "",
    provider_event_id: target.eventId,
    occurrence_key: `orig:${String(meeting.startAt)}`,
    ical_uid: made?.icalUid ?? target.eventId,
    title: meeting.title,
    description: meeting.description,
    start_at: meeting.startAt,
    end_at: meeting.endAt,
    is_all_day: meeting.isAllDay ? 1 : 0,
    is_recurring: meeting.repeats === undefined ? 0 : 1,
    is_cancelled: 0,
    can_edit: 0,
    only_in_airdust: 0,
    is_unsent: sent.state === "confirmed" || sent.state === "uncertain" ? 0 : 1,
    organizer_name: "You",
    organizer_email: teams?.address ?? "",
    rsvp_status: "accepted",
    proposed_slot_label: null,
    rsvp_capability: "teams_native",
    invite_id: null,
    location_name: meeting.locationName === "" ? null : meeting.locationName,
    location_address: null,
    join_url: made?.joinUrl ?? null,
    linked_thread_id: null,
    reminder_minutes: meeting.reminderMinutes,
    repeats: meeting.repeats ?? null,
    changed_at: null,
    attendees_json: describePeople(meeting.people),
  };
}

/**
 * A change that was made before Apple Calendar knew the new meeting goes on to the event it became,
 * unless that was changed there since. One that was called off stays off.
 */
function followNewEvent(db: DatabaseSync, sent: SentRow, payload: unknown): unknown {
  if (!isChange(payload) && !isCancel(payload)) return payload;
  const { target } = payload;
  if (!target.eventId.startsWith(NEW_MEETING_PREFIX) || target.icalUid === "") return payload;
  const event = sqlGet<{ readonly id: string; readonly changed_at: number | null }>(
    db,
    `SELECT id, changed_at FROM calendar_events
     WHERE account_id = ? AND lower(ical_uid) = lower(?) AND (? OR coalesce(changed_at, 0) <= ?)`,
    target.calendarAccountId ?? "",
    target.icalUid,
    Number(isCancel(payload)),
    sent.updated_at,
  );
  if (event === undefined) return payload;
  return { ...payload, target: { ...target, eventId: event.id, changedAt: event.changed_at } };
}

/** Loads everything Teams took that Apple Calendar may not show yet, and new meetings on their way. */
export function loadMeetingOverlay(db: DatabaseSync): MeetingOverlay {
  const sent = listSent(db).map((row) => ({
    row,
    payload: followNewEvent(db, row, parseJsonSafe<unknown>(row.payload_json, undefined)),
  }));
  const taken = sent.filter(({ payload }) => !isCreate(payload));
  const addMailGuests = loadMailGuests(db);
  const apply = (event: CalendarRowSql) => {
    let current: CalendarRowSql | undefined = addMailGuests(event);
    for (const { payload } of taken) {
      if (current === undefined) return undefined;
      current = applySent(current, event, payload);
    }
    return current;
  };
  const newMeetings = sent.flatMap(({ row, payload }) => {
    const meeting = isCreate(payload) ? describeNewMeeting(db, row, payload) : undefined;
    const shown = meeting && apply(meeting);
    return shown === undefined ? [] : [shown];
  });
  const movedIds = taken.flatMap(({ payload }) =>
    isMove(payload) ? [payload.target.eventId] : [],
  );
  const hasAnswers = taken.some(({ row }) => row.kind === MEETING_KINDS.answer);
  return { apply, newMeetings, movedIds, hasAnswers };
}
