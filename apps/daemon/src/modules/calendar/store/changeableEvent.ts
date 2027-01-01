import type { DatabaseSync } from "node:sqlite";

import type { MeetingChangeInput } from "@airdust/contracts";
import { removeJoinText } from "@airdust/shared/calendar/calendarLinks";

import { parseJsonSafe } from "../../../store/queryRows.ts";
import { type CalendarRowSql, findEventRow } from "./CalendarQueries.ts";
import { toPlainDescription } from "./eventDescription.ts";
import { END_OF_DAY_MARGIN_MS, NEW_MEETING_PREFIX, type SeenEvent } from "./meetingPayload.ts";

const LOCAL_EVENT_PREFIX = "ev-local-";
const NAMED_LINK_RE = /<a\b[^>]*\bhref="(https?:[^"]+)"[^>]*>(.*?)<\/a>/gis;

/** An event that can be changed, as it is now. */
export interface ChangeableEvent extends SeenEvent {
  readonly calendarId: string;
  /** Whether it is one date of a series. Only that date changes. */
  readonly isRepeating: boolean;
}

/** Why an event cannot be changed. */
export type UnchangeableReason = "notFound" | "notInCalendarYet" | "locked" | "hasPeople";

/** The own notes of an event as words, in which a named link is followed by its address. */
function readOwnNotes(description: string): string {
  const withAddresses = description.replace(NAMED_LINK_RE, (link, address: string, words: string) =>
    words.includes(address) ? link : `${words} (${address})`,
  );
  return removeJoinText(toPlainDescription(withAddresses)).trim();
}

/** Reads what a draft can change in an event. */
export function describeSeen(row: CalendarRowSql): SeenEvent {
  return {
    eventId: row.id,
    title: row.title,
    notes: readOwnNotes(row.description),
    startAt: row.start_at,
    endAt: row.end_at,
    isAllDay: row.is_all_day === 1,
    locationName: row.location_name ?? "",
  };
}

/** Reads an event of the allowed calendars to change it, or says why that is not possible. */
export function findChangeableEvent(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  id: string,
): ChangeableEvent | UnchangeableReason {
  const row = findEventRow(db, id);
  if (row === undefined || !accountIds.includes(row.account_id)) return "notFound";
  if ([NEW_MEETING_PREFIX, LOCAL_EVENT_PREFIX].some((prefix) => row.id.startsWith(prefix))) {
    return "notInCalendarYet";
  }
  if (row.can_edit !== 1 || row.is_cancelled === 1) return "locked";
  const attendees = parseJsonSafe<ReadonlyArray<{ readonly role?: string }>>(
    row.attendees_json,
    [],
  );
  if (attendees.some(({ role }) => role !== "You" && role !== "Organizer")) return "hasPeople";
  return {
    ...describeSeen(row),
    calendarId: row.account_id,
    isRepeating: row.is_recurring === 1,
  };
}

type EventTimes = Pick<SeenEvent, "startAt" | "endAt" | "isAllDay">;

/** Whether two events take the same time, however the end of a whole day was written down. */
export function isSameTime(one: EventTimes, other: EventTimes): boolean {
  const margin = one.isAllDay ? END_OF_DAY_MARGIN_MS : 0;
  return (
    one.isAllDay === other.isAllDay &&
    one.startAt === other.startAt &&
    Math.abs(one.endAt - other.endAt) <= margin
  );
}

type EventEdit = Pick<
  MeetingChangeInput,
  "title" | "description" | "startAt" | "endAt" | "isAllDay" | "locationName"
>;

/** Reads what an event is like after a change to it. */
function applyEdit(seen: SeenEvent, edit: EventEdit): SeenEvent {
  return {
    ...seen,
    title: edit.title?.trim() ?? seen.title,
    notes: edit.description === undefined ? seen.notes : readOwnNotes(edit.description),
    startAt: edit.startAt ?? seen.startAt,
    endAt: edit.endAt ?? seen.endAt,
    isAllDay: edit.isAllDay ?? seen.isAllDay,
    locationName: edit.locationName ?? seen.locationName,
  };
}

const TEXT_FIELDS = ["title", "notes", "locationName"] as const;

/** Whether an event has everything that a change asked for. */
export function hasEdit(now: SeenEvent, edit: EventEdit): boolean {
  const asked = applyEdit(now, edit);
  return isSameTime(now, asked) && TEXT_FIELDS.every((field) => now[field] === asked[field]);
}

/**
 * Whether somebody else changed the same thing since the event was looked at, so that a change to
 * it would overwrite that. The start, end and whole day are one thing.
 */
export function isOverwriting(now: SeenEvent, seen: SeenEvent, edit: EventEdit): boolean {
  const asked = applyEdit(seen, edit);
  const isTimeNewer = !isSameTime(asked, seen) && !isSameTime(now, seen) && !isSameTime(now, asked);
  const isTextNewer = TEXT_FIELDS.some(
    (field) =>
      asked[field] !== seen[field] && now[field] !== seen[field] && now[field] !== asked[field],
  );
  return isTimeNewer || isTextNewer;
}
