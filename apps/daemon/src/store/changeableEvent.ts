import type { DatabaseSync } from "node:sqlite";

import { removeJoinText } from "@airdust/shared/calendarLinks";

import { findEventRow } from "./CalendarQueries.ts";
import type { ChangedEvent } from "./draftEvent.ts";
import { toPlainDescription } from "./eventDescription.ts";
import { NEW_MEETING_PREFIX } from "./meetingPayload.ts";
import { parseJsonSafe } from "./queryRows.ts";

/** An event that can be changed, as it is now. */
export interface ChangeableEvent extends ChangedEvent {
  readonly calendarId: string;
  /** Whether it is one date of a series. Only that date changes. */
  readonly isRepeating: boolean;
}

/** Why an event cannot be changed. */
export type UnchangeableReason = "notFound" | "notInCalendarYet" | "notTheirs" | "hasPeople";

/** Reads an event of the allowed calendars to change it, or says why that is not possible. */
export function findChangeableEvent(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  id: string,
): ChangeableEvent | UnchangeableReason {
  const row = findEventRow(db, id);
  if (row === undefined || !accountIds.includes(row.account_id)) return "notFound";
  if (row.id.startsWith(NEW_MEETING_PREFIX)) return "notInCalendarYet";
  if (row.can_edit !== 1 || row.is_cancelled === 1) return "notTheirs";
  const attendees = parseJsonSafe<ReadonlyArray<{ readonly role?: string }>>(
    row.attendees_json,
    [],
  );
  if (attendees.some(({ role }) => role !== "You" && role !== "Organizer")) return "hasPeople";
  return {
    calendarId: row.account_id,
    isRepeating: row.is_recurring === 1,
    eventId: row.id,
    title: row.title,
    notes: removeJoinText(toPlainDescription(row.description)).trim(),
    startAt: row.start_at,
    endAt: row.end_at,
    isAllDay: row.is_all_day === 1,
    locationName: row.location_name ?? "",
  };
}
