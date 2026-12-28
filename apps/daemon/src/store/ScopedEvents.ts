import type { DatabaseSync } from "node:sqlite";

import type { CalendarAttendeeView, CalendarEventView, CalendarTone } from "@airdust/contracts";
import { findVideoCallUrl } from "@airdust/shared/calendarLinks";
import {
  type ComparedEvent,
  foldCopies,
  sortCopies,
  toScheduleKey,
} from "@airdust/shared/eventCopies";

import { querySourceConfigs } from "./AgentDraftQueries.ts";
import { DAY_MS, parseJsonSafe, sqlAll, sqlGet } from "./queryRows.ts";
import {
  type AccountFilter,
  filterAccounts,
  formatLocalIso,
  type ScopedItem,
} from "./ScopedItem.ts";
import { excerpt, type Page, takePage } from "./scopedPages.ts";
import type { TimeRange } from "./searchTimeWords.ts";

interface EventRow {
  readonly id: string;
  readonly account_id: string;
  readonly calendar_id: string;
  readonly ical_uid: string;
  readonly occurrence_key: string;
  readonly calendar_label: string;
  readonly title: string;
  readonly description: string;
  readonly start_at: number;
  readonly end_at: number;
  readonly is_all_day: number;
  readonly organizer_name: string;
  readonly rsvp_status: CalendarEventView["rsvpStatus"];
  readonly rsvp_capability: CalendarEventView["rsvpCapability"];
  readonly can_edit: number;
  readonly is_cancelled: number;
  readonly location_name: string | null;
  readonly join_url: string | null;
  readonly attendees_json: string;
}

function mapEvent(row: EventRow): ScopedItem {
  const isAllDay = row.is_all_day === 1;
  const attendees = parseJsonSafe<Array<CalendarAttendeeView>>(row.attendees_json, []);
  return {
    kind: "event",
    id: row.id,
    accountId: row.account_id,
    title: row.title,
    calendar: row.calendar_label,
    start: isAllDay ? formatLocalIso(row.start_at).slice(0, 10) : formatLocalIso(row.start_at),
    end: isAllDay ? formatLocalIso(row.end_at).slice(0, 10) : formatLocalIso(row.end_at),
    allDay: isAllDay,
    myResponse: row.rsvp_status,
    cancelled: row.is_cancelled === 1 || undefined,
    location: row.location_name ?? undefined,
    link: row.join_url ?? undefined,
    joinUrl: findVideoCallUrl({
      joinUrl: row.join_url ?? undefined,
      locationName: row.location_name ?? undefined,
      description: row.description,
      isCancelled: row.is_cancelled === 1,
    }),
    organizer: row.organizer_name || undefined,
    attendees: attendees.map((person) => person.name || person.email),
    notes: row.description || undefined,
  };
}

type ComparedRow = ComparedEvent & { readonly row: EventRow };

function toComparedEvent(row: EventRow): ComparedRow {
  return {
    row,
    id: row.id,
    title: row.title,
    startAt: row.start_at,
    endAt: row.end_at,
    isAllDay: row.is_all_day === 1,
    isCancelled: row.is_cancelled === 1,
    rsvpStatus: row.rsvp_status,
    rsvpCapability: row.rsvp_capability,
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
function foldCalendars(rows: ReadonlyArray<EventRow>): ReadonlyArray<ComparedRow> {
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

function readScopedCalendarFilter(db: DatabaseSync): {
  readonly isOff: boolean;
  readonly allowedTones: ReadonlyArray<CalendarTone> | undefined;
} {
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

/**
 * Lists events overlapping a time range in the allowed calendars, earliest first, with short notes.
 * One that is in several calendars is there once, as in the app.
 */
export function listScopedEvents(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  { range, page }: { readonly range: TimeRange; readonly page: Page },
): ScopedEventList {
  const filter = readScopedCalendarFilter(db);
  if (filter.isOff || filter.allowedTones?.length === 0) {
    return { events: [], hasMoreEvents: false };
  }
  const accounts = filterAccounts(accountIds);
  const toneClause =
    filter.allowedTones === undefined
      ? ""
      : ` AND calendar_id IN (${filter.allowedTones.map(() => "?").join(", ")})`;
  const rows = sqlAll<EventRow>(
    db,
    `SELECT * FROM calendar_events
     WHERE rowid IN (
       SELECT rowid FROM calendar_events
       WHERE is_long = 0 AND start_at >= ? AND start_at < ? AND end_at > ?
       UNION ALL
       SELECT rowid FROM calendar_events WHERE is_long = 1 AND start_at < ? AND end_at > ?
     ) AND +${accounts.sql}${toneClause}
     ORDER BY start_at, account_id, calendar_id, provider_event_id, occurrence_key`,
    range.fromMs - DAY_MS,
    range.toMs,
    range.fromMs,
    range.toMs,
    range.fromMs,
    ...accounts.ids,
    ...(filter.allowedTones ?? []),
  );
  const { items, nextOffset } = takePage(foldCalendars(rows), page);
  return {
    events: items.map(({ row }) => ({
      ...mapEvent(row),
      notes: excerpt(row.description) || undefined,
    })),
    hasMoreEvents: nextOffset !== undefined,
    nextOffset,
  };
}

/** Opens one calendar event in the allowed calendars. */
export function findEvent(
  db: DatabaseSync,
  accounts: AccountFilter,
  id: string,
): ScopedItem | undefined {
  const filter = readScopedCalendarFilter(db);
  if (filter.isOff || filter.allowedTones?.length === 0) return undefined;
  const toneClause =
    filter.allowedTones === undefined
      ? ""
      : ` AND calendar_id IN (${filter.allowedTones.map(() => "?").join(", ")})`;
  const row = sqlGet<EventRow>(
    db,
    `SELECT * FROM calendar_events WHERE id = ? AND ${accounts.sql}${toneClause}`,
    id,
    ...accounts.ids,
    ...(filter.allowedTones ?? []),
  );
  return row === undefined ? undefined : mapEvent(row);
}
