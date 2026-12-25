import type { DatabaseSync } from "node:sqlite";

import type { CalendarAttendeeView } from "@airdust/contracts";
import { findVideoCallUrl } from "@airdust/shared/calendarLinks";

import { parseJsonSafe, sqlAll, sqlGet } from "./queryRows.ts";
import {
  type AccountFilter,
  filterAccounts,
  formatLocalIso,
  type ScopedItem,
} from "./ScopedItem.ts";

const EVENT_LIMIT = 200;

interface EventRow {
  readonly id: string;
  readonly account_id: string;
  readonly calendar_label: string;
  readonly title: string;
  readonly description: string;
  readonly start_at: number;
  readonly end_at: number;
  readonly is_all_day: number;
  readonly organizer_name: string;
  readonly rsvp_status: string;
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

/** The earliest events in a time range, and whether there were too many to list. */
export interface ScopedEventList {
  readonly events: ReadonlyArray<ScopedItem>;
  readonly hasMoreEvents: boolean;
}

/** Lists events overlapping a time range in the allowed calendars, earliest first. */
export function listScopedEvents(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  range: { readonly fromMs: number; readonly toMs: number },
): ScopedEventList {
  const accounts = filterAccounts(accountIds);
  const rows = sqlAll<EventRow>(
    db,
    `SELECT * FROM calendar_events WHERE ${accounts.sql} AND start_at < ? AND end_at > ?
     ORDER BY start_at ASC LIMIT ${String(EVENT_LIMIT + 1)}`,
    ...accounts.ids,
    range.toMs,
    range.fromMs,
  );
  return {
    events: rows.slice(0, EVENT_LIMIT).map(mapEvent),
    hasMoreEvents: rows.length > EVENT_LIMIT,
  };
}

/** Opens one calendar event in the allowed calendars. */
export function findEvent(
  db: DatabaseSync,
  accounts: AccountFilter,
  id: string,
): ScopedItem | undefined {
  const row = sqlGet<EventRow>(
    db,
    `SELECT * FROM calendar_events WHERE id = ? AND ${accounts.sql}`,
    id,
    ...accounts.ids,
  );
  return row === undefined ? undefined : mapEvent(row);
}
