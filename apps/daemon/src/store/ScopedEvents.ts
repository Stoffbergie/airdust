import type { DatabaseSync } from "node:sqlite";

import type {
  CalendarAttendeeView,
  CalendarEventView,
  CalendarTone,
  RsvpStatus,
} from "@airdust/contracts";
import { findVideoCallUrl } from "@airdust/shared/calendarLinks";
import {
  type ComparedEvent,
  foldCopies,
  sortCopies,
  toScheduleKey,
} from "@airdust/shared/eventCopies";

import { querySourceConfigs } from "./AgentDraftQueries.ts";
import { type CalendarRowSql, findEventRow, listEventRows } from "./CalendarQueries.ts";
import { describeScopedCall, type ScopedCall } from "./meetingCalls.ts";
import { parseJsonSafe, sqlGet } from "./queryRows.ts";
import { type AccountFilter, formatLocalIso, type ScopedItem } from "./ScopedItem.ts";
import { excerpt, type Page, takePage } from "./scopedPages.ts";
import type { TimeRange } from "./searchTimeWords.ts";

const ANSWERS: Readonly<Record<RsvpStatus, string>> = {
  accepted: "accepted",
  maybe: "maybe",
  declined: "declined",
  pending: "no answer known",
  proposed: "proposed another time",
};

/** Lists who is asked to come, which the organizer and a room are not. */
export function listAsked(row: CalendarRowSql): ReadonlyArray<CalendarAttendeeView> {
  const attendees = parseJsonSafe<Array<CalendarAttendeeView>>(row.attendees_json, []);
  const organizerEmail = row.organizer_email.toLowerCase();
  return attendees.filter(
    ({ role, email }) =>
      role !== "Organizer" &&
      role !== "Room" &&
      (email === "" || email.toLowerCase() !== organizerEmail),
  );
}

/** Lists the guests by what they answered, without the owner, as `myResponse` says that. */
function describeGuests(
  asked: ReadonlyArray<CalendarAttendeeView>,
): Record<string, ReadonlyArray<string>> | undefined {
  const guests = asked.filter(({ role }) => role !== "You");
  if (guests.length === 0) return undefined;
  const byAnswer = Map.groupBy(guests, ({ responseStatus }) => ANSWERS[responseStatus]);
  return Object.fromEntries(
    [...byAnswer].map(([answer, people]) => [
      answer,
      people.map(({ name, email }) => name || email),
    ]),
  );
}

/** Says when an event starts and ends, with only the days when it lasts all day. */
export function describeTimes(row: CalendarRowSql): {
  readonly start: string;
  readonly end: string;
} {
  const start = formatLocalIso(row.start_at);
  const end = formatLocalIso(row.end_at);
  return row.is_all_day === 1
    ? { start: start.slice(0, 10), end: end.slice(0, 10) }
    : { start, end };
}

/** Gives the last day an event is on. An event of whole days ends when the day after it starts. */
export function describeLastDay({ start_at: startMs, end_at: endMs }: CalendarRowSql): string {
  return formatLocalIso(Math.max(startMs, endMs - 1)).slice(0, 10);
}

function describeCallOf(
  row: CalendarRowSql,
  accountIds: ReadonlyArray<string>,
): ScopedCall | undefined {
  if (row.is_all_day === 1 || row.is_cancelled === 1) return undefined;
  return describeScopedCall(toComparedEvent(row), accountIds);
}

function mapEvent(row: CalendarRowSql, accountIds: ReadonlyArray<string>): ScopedItem {
  const isAllDay = row.is_all_day === 1;
  const asked = listAsked(row);
  return {
    kind: "event",
    id: row.id,
    accountId: row.account_id,
    title: row.title,
    calendar: row.calendar_label,
    ...describeTimes(row),
    allDay: isAllDay,
    lastDay: isAllDay ? describeLastDay(row) : undefined,
    myResponse: asked.length === 0 ? undefined : row.rsvp_status,
    cancelled: row.is_cancelled === 1 || undefined,
    location: row.location_name ?? undefined,
    link: row.join_url ?? undefined,
    joinUrl: findVideoCallUrl({
      joinUrl: row.join_url ?? undefined,
      locationName: row.location_name ?? undefined,
      description: row.description,
      isCancelled: row.is_cancelled === 1,
    }),
    call: describeCallOf(row, accountIds),
    organizer: row.organizer_name || undefined,
    attendees: describeGuests(asked),
    notes: row.description || undefined,
  };
}

type ComparedRow = ComparedEvent & { readonly row: CalendarRowSql };

function toComparedEvent(row: CalendarRowSql): ComparedRow {
  return {
    row,
    id: row.id,
    title: row.title,
    startAt: row.start_at,
    endAt: row.end_at,
    isAllDay: row.is_all_day === 1,
    isCancelled: row.is_cancelled === 1,
    rsvpStatus: row.rsvp_status as RsvpStatus,
    rsvpCapability: row.rsvp_capability as CalendarEventView["rsvpCapability"],
    canEdit: row.can_edit === 1,
    joinUrl: row.join_url ?? undefined,
    locationName: row.location_name ?? undefined,
    description: row.description,
  };
}

/**
 * Numbers events with the same title and time, so that only those with the same number can be
 * copies. Two events that are in one calendar, or have a copy in the same one, get another number.
 */
function numberAlike(events: ReadonlyArray<ReadonlyArray<ComparedRow>>): Array<ComparedRow> {
  const calendarsByNumber = new Map<string, Array<Set<string>>>();
  return events.flatMap((copies) => {
    const [event] = sortCopies(copies);
    if (event === undefined) return [];
    const inCalendars = copies.map(({ row }) => `${row.account_id}\n${row.calendar_id}`);
    const taken = calendarsByNumber.get(toScheduleKey(event)) ?? [];
    calendarsByNumber.set(toScheduleKey(event), taken);
    const free = taken.findIndex((calendars) => !inCalendars.some((id) => calendars.has(id)));
    const number = free === -1 ? taken.length : free;
    taken[number] = new Set([...(taken[number] ?? []), ...inCalendars]);
    return [{ ...event, dateKey: String(number) }];
  });
}

/**
 * Gives an event that is in several calendars once, as in the app. Two events of one calendar are
 * never copies, whatever they are called.
 */
export function foldCalendars(rows: ReadonlyArray<CalendarRowSql>): ReadonlyArray<ComparedRow> {
  const occurrences = Map.groupBy(rows.map(toComparedEvent), ({ row }) =>
    row.ical_uid === "" ? row.id : `${row.ical_uid}\n${row.occurrence_key}`,
  );
  return foldCopies(numberAlike([...occurrences.values()])).toSorted(
    (a, b) => a.startAt - b.startAt,
  );
}

/** The earliest events in a time range, and whether there were too many to list. */
export interface ScopedEventList {
  readonly events: ReadonlyArray<ScopedItem>;
  readonly hasMoreEvents: boolean;
  readonly nextOffset?: number | undefined;
}

const CALENDAR_TONES = ["work", "personal", "teams"] as const satisfies ReadonlyArray<CalendarTone>;

interface CalendarFilter {
  readonly isOff: boolean;
  readonly allowedTones: ReadonlyArray<string> | undefined;
}

function readScopedCalendarFilter(db: DatabaseSync): CalendarFilter {
  const calendar = querySourceConfigs(db).calendar;
  if (calendar.isOff === true) return { isOff: true, allowedTones: undefined };
  const hasSampleCalendars =
    sqlGet(
      db,
      `SELECT 1 FROM accounts WHERE id IN ('calendar:work', 'calendar:personal') LIMIT 1`,
    ) !== undefined;
  if (!hasSampleCalendars) return { isOff: false, allowedTones: undefined };
  return { isOff: false, allowedTones: CALENDAR_TONES.filter((tone) => calendar.cals[tone]) };
}

function isReadable(
  row: CalendarRowSql,
  accountIds: ReadonlyArray<string>,
  { allowedTones }: CalendarFilter,
): boolean {
  return accountIds.includes(row.account_id) && (allowedTones?.includes(row.calendar_id) ?? true);
}

function toEventKey(row: CalendarRowSql): string {
  return [row.account_id, row.calendar_id, row.provider_event_id, row.occurrence_key].join("\n");
}

/** Whether there is a calendar to read, as without one nobody can tell what time is free. */
export function hasReadableCalendar(db: DatabaseSync, accountIds: ReadonlyArray<string>): boolean {
  const { isOff, allowedTones } = readScopedCalendarFilter(db);
  if (isOff || allowedTones?.length === 0) return false;
  const calendar = sqlGet(
    db,
    `SELECT 1 FROM accounts JOIN json_each(?) ON accounts.id = value
     WHERE source = 'calendar' OR EXISTS (SELECT 1 FROM calendar_events WHERE account_id = accounts.id)
     LIMIT 1`,
    JSON.stringify(accountIds),
  );
  return calendar !== undefined;
}

/** Reads the events overlapping a time range in the allowed calendars, earliest first. */
export function readEvents(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  range: TimeRange,
): ReadonlyArray<CalendarRowSql> {
  const filter = readScopedCalendarFilter(db);
  if (filter.isOff || filter.allowedTones?.length === 0) return [];
  return listEventRows(db, { rangeStartMs: range.fromMs, rangeEndMs: range.toMs })
    .filter((row) => isReadable(row, accountIds, filter) && row.is_unsent !== 1)
    .toSorted((a, b) => a.start_at - b.start_at || toEventKey(a).localeCompare(toEventKey(b)));
}

/**
 * Lists the events of a time range in the allowed calendars, earliest first, with short notes. One
 * that is in several calendars is there once, as in the app.
 */
export function listScopedEvents(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  { range, page }: { readonly range: TimeRange; readonly page: Page },
): ScopedEventList {
  const { items, nextOffset } = takePage(foldCalendars(readEvents(db, accountIds, range)), page);
  return {
    events: items.map(({ row }) => ({
      ...mapEvent(row, accountIds),
      notes: excerpt(row.description) || undefined,
    })),
    hasMoreEvents: nextOffset !== undefined,
    nextOffset,
  };
}

/** Leaves out the longer details of a meeting, which `read` gives. */
export function describeMeeting(event: ScopedItem): Record<string, unknown> {
  const { notes: _notes, attendees: _attendees, link: _link, calendar: _calendar, ...rest } = event;
  return rest;
}

/** Someone in a meeting. Either can be empty. */
export type MeetingGuest = Pick<CalendarAttendeeView, "name" | "email">;

/** Whether someone is at an event. Its organizer need not be on the list of who was asked. */
function isWith(row: CalendarRowSql, isThem: (person: MeetingGuest) => boolean): boolean {
  const attendees = parseJsonSafe<ReadonlyArray<CalendarAttendeeView>>(row.attendees_json, []);
  const attendee = attendees.find(isThem);
  if (attendee !== undefined) return attendee.responseStatus !== "declined";
  return isThem({ name: row.organizer_name, email: row.organizer_email });
}

/** Lists the other people in the meetings of a time range, with rooms left out. */
export function listMeetingGuests(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  range: TimeRange,
): ReadonlyArray<MeetingGuest> {
  return readEvents(db, accountIds, range).flatMap((row) => {
    const attendees = parseJsonSafe<ReadonlyArray<CalendarAttendeeView>>(row.attendees_json, []);
    const own = attendees.find(({ role }) => role === "You")?.email.toLowerCase();
    const organizer = { name: row.organizer_name, email: row.organizer_email };
    const others = attendees.filter(({ role }) => role !== "You" && role !== "Room");
    return [organizer, ...others].filter(
      ({ name, email }) =>
        name + email !== "" && name !== "You" && (email === "" || email.toLowerCase() !== own),
    );
  });
}

/**
 * Lists the meetings of a time range with one person, earliest first, without those that are off or
 * that the owner does not go to. A copy that does not say who is in it is passed over.
 */
export function listScopedMeetingsWith(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  request: {
    readonly range: TimeRange;
    readonly nowMs: number;
    readonly isThem: (one: MeetingGuest) => boolean;
  },
): ReadonlyArray<{
  readonly isOver: boolean;
  readonly endMs: number;
  readonly meeting: Record<string, unknown>;
}> {
  const { range, nowMs, isThem } = request;
  const rows = readEvents(db, accountIds, range).filter(
    (row) => row.is_cancelled !== 1 && row.rsvp_status !== "declined" && isWith(row, isThem),
  );
  return foldCalendars(rows).map(({ row }) => {
    const call = describeCallOf(row, accountIds);
    const isOver =
      call?.endedAt !== undefined || (call?.onSince === undefined && row.end_at <= nowMs);
    const endMs = call?.endedAt === undefined ? row.end_at : Date.parse(call.endedAt);
    return { isOver, endMs, meeting: describeMeeting(mapEvent(row, accountIds)) };
  });
}

/** Finds an event that the person lets a connection read. */
export function findReadableEvent(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  id: string,
): CalendarRowSql | undefined {
  const filter = readScopedCalendarFilter(db);
  if (filter.isOff || filter.allowedTones?.length === 0) return undefined;
  const row = findEventRow(db, id);
  return row !== undefined && isReadable(row, accountIds, filter) ? row : undefined;
}

/** Opens one calendar event in the allowed calendars. */
export function findEvent(
  db: DatabaseSync,
  accounts: AccountFilter,
  id: string,
): ScopedItem | undefined {
  const row = findReadableEvent(db, accounts.ids, id);
  return row && mapEvent(row, accounts.ids);
}
