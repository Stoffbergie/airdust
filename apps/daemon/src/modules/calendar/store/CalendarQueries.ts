// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import type {
  CalendarAttendeeView,
  CalendarEventView,
  CalendarRepeat,
  CalendarTone,
  RsvpStatus,
} from "@airdust/contracts";
import {
  dedupeCalendarEvents,
  findOverlappingEvents,
  layoutCalendarDayEvents,
} from "@airdust/shared/calendar/calendarLayout";

import { DAY_MS, parseJsonSafe, sqlAll, sqlGet } from "../../../store/queryRows.ts";
import { formatEventTimeRange, sliceEventByDay, toWallClock } from "./calendarDaySlices.ts";
import { loadMeetingOverlay } from "./MeetingOverlay.ts";
import { MEETING_KINDS, NEW_MEETING_PREFIX, toSeriesUid } from "./meetingPayload.ts";

/** One stored event. */
export interface CalendarRowSql {
  readonly id: string;
  readonly account_id: string;
  readonly calendar_id: string;
  readonly calendar_label: string;
  readonly provider_event_id: string;
  readonly occurrence_key: string;
  readonly ical_uid: string;
  readonly title: string;
  readonly description: string;
  readonly start_at: number;
  readonly end_at: number;
  readonly is_all_day: number;
  readonly is_recurring: number;
  readonly is_cancelled: number;
  readonly can_edit: number;
  readonly only_in_airdust: number;
  readonly is_unsent?: number | undefined;
  readonly organizer_name: string;
  readonly organizer_email: string;
  readonly rsvp_status: string;
  readonly proposed_slot_label: string | null;
  readonly rsvp_capability: string;
  readonly invite_id: string | null;
  readonly location_name: string | null;
  readonly location_address: string | null;
  readonly join_url: string | null;
  readonly linked_thread_id: string | null;
  readonly reminder_minutes: number | null;
  readonly repeats: string | null;
  readonly changed_at: number | null;
  readonly attendees_json: string;
}

function mapOptionalFields(row: CalendarRowSql) {
  return {
    proposedSlotLabel: row.proposed_slot_label ?? undefined,
    inviteId: row.invite_id ?? undefined,
    organizerName: row.organizer_name || undefined,
    organizerEmail: row.organizer_email || undefined,
    locationName: row.location_name ?? undefined,
    locationAddress: row.location_address ?? undefined,
    joinUrl: row.join_url ?? undefined,
    linkedThreadId: row.linked_thread_id ?? undefined,
    reminderMinutes: row.reminder_minutes ?? undefined,
    repeats: (row.repeats as CalendarRepeat | null) ?? undefined,
    changedAt: row.changed_at ?? undefined,
  };
}

function mapCalendarRow(row: CalendarRowSql, nowMs: number, useUtc: boolean): CalendarEventView {
  const start = toWallClock(row.start_at, useUtc);
  const isAllDay = row.is_all_day === 1;
  const attendees = parseJsonSafe<Array<CalendarAttendeeView>>(row.attendees_json, []);
  return {
    id: row.id,
    accountId: row.account_id,
    calendarId: row.calendar_id as CalendarTone,
    calendarLabel: row.calendar_label,
    providerEventId: row.provider_event_id,
    occurrenceKey: row.occurrence_key,
    icalUid: row.ical_uid,
    owningAccounts: [row.account_id],
    title: row.title,
    timeRange: formatEventTimeRange({ startAt: row.start_at, endAt: row.end_at, isAllDay }, useUtc),
    detail: row.location_name ?? row.organizer_name,
    description: row.description,
    dayOfMonth: start.day,
    dateKey: start.dateKey,
    dayLabel: start.dayLabel,
    startAt: row.start_at,
    endAt: row.end_at,
    startHour: start.hour,
    durationMinutes: Math.round((row.end_at - row.start_at) / 60_000),
    isAllDay,
    isRecurring: row.is_recurring === 1,
    isCancelled: row.is_cancelled === 1,
    canEdit: row.can_edit === 1,
    onlyInAirdust: !useUtc && row.only_in_airdust === 1,
    isUnsent: row.is_unsent === 1,
    past: row.end_at < nowMs,
    pending: row.rsvp_status === "pending",
    rsvpStatus: row.rsvp_status as RsvpStatus,
    ...mapOptionalFields(row),
    rsvpCapability: row.rsvp_capability as CalendarEventView["rsvpCapability"],
    conflictColumn: 0,
    conflictColumns: 1,
    attendees,
  };
}

function attachOverlapSummaries(
  dayEvents: ReadonlyArray<CalendarEventView>,
): Array<CalendarEventView> {
  const positioned = layoutCalendarDayEvents(dayEvents);
  return positioned.map((ev) => {
    const firstConflict = findOverlappingEvents(ev, positioned)[0];
    if (firstConflict === undefined || ev.isCancelled) {
      return ev;
    }
    const overlapMins = Math.round(
      (Math.min(ev.endAt, firstConflict.endAt) - Math.max(ev.startAt, firstConflict.startAt)) /
        60_000,
    );
    return {
      ...ev,
      overlapSummary: `Overlaps ${firstConflict.title} · ${String(overlapMins)} min`,
    };
  });
}

const CAL_SELECT = `SELECT id, account_id, calendar_id, calendar_label, provider_event_id, occurrence_key,
  ical_uid, title, description, start_at, end_at, is_all_day, organizer_name, organizer_email, rsvp_status,
  proposed_slot_label, rsvp_capability, invite_id, location_name, location_address, join_url,
  linked_thread_id, reminder_minutes, attendees_json, is_recurring, is_cancelled, can_edit,
  repeats, changed_at,
  (id LIKE 'ev-local-%' OR EXISTS (
    SELECT 1 FROM local_calendar_overrides kept WHERE kept.event_id = id AND kept.title IS NOT NULL
  )) AS only_in_airdust FROM calendar_events`;

/** Reads every stored event with pending Teams meeting updates applied. */
export function listAllCalendarRows(db: DatabaseSync): Array<CalendarRowSql> {
  const overlay = loadMeetingOverlay(db);
  const stored = sqlAll<CalendarRowSql>(db, CAL_SELECT).flatMap((row) => overlay.apply(row) ?? []);
  return [...stored, ...overlay.newMeetings];
}

/** Reads the events with these ids, each date of a series and new meetings too. */
export function listSeriesRows(
  db: DatabaseSync,
  seriesUids: ReadonlyArray<string>,
): Array<CalendarRowSql> {
  const overlay = loadMeetingOverlay(db);
  const stored = sqlAll<CalendarRowSql>(
    db,
    `${CAL_SELECT} WHERE lower(substr(ical_uid, 1, instr(ical_uid || '/RID=', '/RID=') - 1)) IN (
         SELECT value FROM json_each(?))`,
    JSON.stringify(seriesUids),
  ).flatMap((row) => overlay.apply(row) ?? []);
  const isAsked = ({ ical_uid }: CalendarRowSql) => seriesUids.includes(toSeriesUid(ical_uid));
  return [...stored, ...overlay.newMeetings.filter(isAsked)];
}

/** Reads one event exactly as Apple Calendar last gave it. */
export function findStoredEvent(db: DatabaseSync, id: string): CalendarRowSql | undefined {
  return sqlGet<CalendarRowSql>(db, `${CAL_SELECT} WHERE id = ?`, id);
}

/** Finds an event of a calendar that was moved, which changed its id. */
function findMovedEvent(
  db: DatabaseSync,
  oldId: string,
  accountId: string,
): CalendarRowSql | undefined {
  const rows = sqlAll<CalendarRowSql>(
    db,
    `${CAL_SELECT} WHERE is_recurring = 0 AND 'ek-' || provider_event_id = ? AND account_id = ?`,
    oldId.replace(/-orig:\d+(@.*)?$/, ""),
    accountId,
  );
  return rows.length === 1 ? rows[0] : undefined;
}

/** Finds an event a connection read before it was moved. */
function findReadEvent(db: DatabaseSync, oldId: string): CalendarRowSql | undefined {
  const read = sqlGet<{ readonly accountId: string | null }>(
    db,
    `SELECT target_account_id AS accountId FROM activity_log WHERE target_inbox_id = ?
     ORDER BY created_at DESC LIMIT 1`,
    oldId,
  );
  return read?.accountId ? findMovedEvent(db, oldId, read.accountId) : undefined;
}

/** Gives the id that an event of a calendar has now, also when it was moved since. */
export function findCurrentEventId(db: DatabaseSync, accountId: string, id: string): string {
  if (findStoredEvent(db, id) !== undefined) return id;
  return findMovedEvent(db, id, accountId)?.id ?? id;
}

/** Finds what a new meeting became in Apple Calendar, for a panel that was opened before that. */
function findArrivedMeeting(db: DatabaseSync, id: string): CalendarRowSql | undefined {
  if (!id.startsWith(NEW_MEETING_PREFIX)) return undefined;
  return sqlGet<CalendarRowSql>(
    db,
    `${CAL_SELECT} WHERE (account_id, lower(ical_uid)) IN (
       SELECT payload_json ->> '$.meeting.calendarAccountId',
         lower(payload_json ->> '$.made.icalUid')
       FROM outbox WHERE kind = ? AND payload_json ->> '$.target.eventId' = ?)`,
    MEETING_KINDS.create,
    id,
  );
}

/** Finds one event the way it is now, also when Apple Calendar lags behind. */
export function findEventRow(db: DatabaseSync, id: string): CalendarRowSql | undefined {
  const overlay = loadMeetingOverlay(db);
  const stored = findStoredEvent(db, id) ?? findReadEvent(db, id) ?? findArrivedMeeting(db, id);
  return stored === undefined
    ? overlay.newMeetings.find((meeting) => meeting.id === id)
    : overlay.apply(stored);
}

/** Reads one event as a whole, not cut into days. */
export function queryCalendarEvent(
  db: DatabaseSync,
  options: { readonly id: string; readonly nowMs: number; readonly useUtc: boolean },
): CalendarEventView | undefined {
  const row = findEventRow(db, options.id);
  return row === undefined ? undefined : mapCalendarRow(row, options.nowMs, options.useUtc);
}

/** Reads the events of a stretch of time the way they are now, also when Apple Calendar lags behind. */
export function listEventRows(
  db: DatabaseSync,
  range: { readonly rangeStartMs: number; readonly rangeEndMs: number },
): Array<CalendarRowSql> {
  const overlay = loadMeetingOverlay(db);
  const stored = sqlAll<CalendarRowSql>(
    db,
    `${CAL_SELECT} WHERE is_long = 0 AND start_at >= ? AND start_at < ? AND end_at > ?
     UNION ALL
     ${CAL_SELECT} WHERE is_long = 1 AND start_at < ? AND end_at > ?
     UNION ALL
     ${CAL_SELECT} WHERE id IN (SELECT value FROM json_each(?))`,
    range.rangeStartMs - DAY_MS,
    range.rangeEndMs,
    range.rangeStartMs,
    range.rangeEndMs,
    range.rangeStartMs,
    JSON.stringify(overlay.movedIds),
  );
  const storedOnce = new Map(stored.map((row) => [row.id, row])).values();
  const current = [...storedOnce].flatMap((row) => overlay.apply(row) ?? []);
  return [...current, ...overlay.newMeetings].filter(
    (row) => row.start_at < range.rangeEndMs && row.end_at > range.rangeStartMs,
  );
}

/** Queries calendar events using the Two-Tier partial B-Tree index, deduplicating visually. */
export function queryCalendarEvents(
  db: DatabaseSync,
  options: {
    readonly rangeStartMs: number;
    readonly rangeEndMs: number;
    readonly nowMs: number;
    readonly useUtc?: boolean | undefined;
    readonly enabledTones?: ReadonlyArray<CalendarTone> | undefined;
    readonly enabledAccountIds?: ReadonlySet<string> | undefined;
    readonly disabledAccountIds?: ReadonlySet<string> | undefined;
  },
): Array<CalendarEventView> {
  const useUtc = options.useUtc ?? true;
  const rows = listEventRows(db, options);
  const mapped = rows
    .map((row) => mapCalendarRow(row, options.nowMs, useUtc))
    .filter((event) => {
      if (options.disabledAccountIds?.has(event.accountId) === true) return false;
      if (
        options.enabledAccountIds !== undefined &&
        !options.enabledAccountIds.has(event.accountId)
      ) {
        return false;
      }
      return options.enabledTones === undefined || options.enabledTones.includes(event.calendarId);
    });
  const deduped = dedupeCalendarEvents(mapped);
  const byDay = new Map<string, Array<CalendarEventView>>();
  for (const ev of deduped) {
    for (const slice of sliceEventByDay(ev, {
      startMs: options.rangeStartMs,
      endMs: options.rangeEndMs,
      useUtc,
    })) {
      const list = byDay.get(slice.dateKey) ?? [];
      list.push(slice);
      byDay.set(slice.dateKey, list);
    }
  }
  const laidOut: Array<CalendarEventView> = [];
  for (const dayEvents of byDay.values()) {
    laidOut.push(...attachOverlapSummaries(dayEvents));
  }
  return laidOut.sort((a, b) => a.dateKey.localeCompare(b.dateKey) || a.startAt - b.startAt);
}
