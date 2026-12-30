import type { DatabaseSync } from "node:sqlite";

import * as Schema from "effect/Schema";

import type { DraftEventView } from "@airdust/contracts";

import { findCurrentEventId } from "./CalendarQueries.ts";
import { findChangeableEvent, isSameTime } from "./changeableEvent.ts";
import { queryMailCalendars } from "./MailMeetingQueries.ts";
import { SeenEvent } from "./meetingPayload.ts";
import { queryMeetingCalendars } from "./MeetingQueries.ts";
import { parseJsonSafe, sqlGet } from "./queryRows.ts";

/** What a draft keeps of its event. The calendar, title, people and notes are in the draft itself. */
export const DraftEvent = Schema.Struct({
  startAt: Schema.Number,
  endAt: Schema.Number,
  isAllDay: Schema.Boolean,
  locationName: Schema.String,
  withCall: Schema.Boolean,
  /** The account that invites the people, as the person sees it before they approve. */
  senderId: Schema.optional(Schema.String),
  /** The event it changes, as it was when the draft was written. Left out for a new event. */
  changes: Schema.optional(SeenEvent),
});
export type DraftEvent = typeof DraftEvent.Type;

const isDraftEvent = Schema.is(DraftEvent);

export function parseDraftEvent(eventJson: string | null): DraftEvent | undefined {
  const event = parseJsonSafe<unknown>(eventJson ?? "", undefined);
  return isDraftEvent(event) ? event : undefined;
}

/** Names a calendar, with its account when another calendar has the same name. */
function nameCalendar(db: DatabaseSync, calendarId: string): string {
  const calendar = sqlGet<{
    readonly display_name: string;
    readonly label: string;
    readonly has_namesake: number;
  }>(
    db,
    `SELECT display_name, label, EXISTS (
       SELECT 1 FROM accounts other
       WHERE other.source = 'calendar' AND other.enabled = 1 AND other.id <> accounts.id
         AND other.display_name = accounts.display_name) AS has_namesake
     FROM accounts WHERE id = ?`,
    calendarId,
  );
  if (calendar === undefined) return "";
  const { display_name: name, label, has_namesake: hasNamesake } = calendar;
  const isAccountTelling = label !== "" && label !== name;
  return hasNamesake === 1 && isAccountTelling ? `${name} (${label})` : name;
}

/**
 * Describes a change to an event for the window. The times or place it leaves alone are those the
 * event has now, because approving keeps them.
 */
function describeChangedEvent(
  db: DatabaseSync,
  calendarId: string,
  event: DraftEvent & { readonly changes: SeenEvent },
) {
  const { changes: seen } = event;
  const eventId = findCurrentEventId(db, calendarId, seen.eventId);
  const now = findChangeableEvent(db, [calendarId], eventId);
  const current = typeof now === "string" ? seen : now;
  const times = isSameTime(event, seen) ? current : event;
  const oldTimes = isSameTime(event, seen) ? current : seen;
  const isPlaceKept = event.locationName === seen.locationName;
  return {
    startAt: times.startAt,
    endAt: times.endAt,
    isAllDay: times.isAllDay,
    locationName: isPlaceKept ? current.locationName : event.locationName,
    before: {
      title: seen.title,
      notes: seen.notes,
      startAt: oldTimes.startAt,
      endAt: oldTimes.endAt,
      isAllDay: oldTimes.isAllDay,
      locationName: isPlaceKept ? current.locationName : seen.locationName,
      isOneOfSeries: typeof now === "string" ? undefined : now.isRepeating,
    },
  };
}

/** Describes the event of a draft for the window. */
export function describeDraftEvent(
  db: DatabaseSync,
  { calendarId, eventJson }: { readonly calendarId: string; readonly eventJson: string | null },
): DraftEventView | undefined {
  const event = parseDraftEvent(eventJson);
  if (event === undefined) return undefined;
  const { startAt, endAt, isAllDay, locationName, withCall, changes } = event;
  return {
    calendarName: nameCalendar(db, calendarId),
    startAt,
    endAt,
    isAllDay,
    locationName,
    withCall,
    ...(changes && describeChangedEvent(db, calendarId, { ...event, changes })),
  };
}

/** How the people in the events of a calendar are invited. */
export type InviteRoute =
  | { readonly kind: "teams"; readonly accountId: string }
  | {
      readonly kind: "mail";
      readonly accountId: string;
      /** The accounts to choose from when the calendar has none of its own. */
      readonly choices: ReadonlyArray<string>;
    };

/** Whether a calendar can invite people from this account. */
export function canInviteFrom(route: InviteRoute | undefined, senderId: string): boolean {
  if (route === undefined) return false;
  return (
    route.accountId === senderId || (route.kind === "mail" && route.choices.includes(senderId))
  );
}

/** Finds how a calendar invites people, or nothing when Airdust knows no account to do it from. */
export function findInviteRoute(db: DatabaseSync, calendarId: string): InviteRoute | undefined {
  const isAsked = (calendar: { readonly calendarAccountId: string }) =>
    calendar.calendarAccountId === calendarId;
  const teams = queryMeetingCalendars(db).find(isAsked);
  if (teams !== undefined) return { kind: "teams", accountId: teams.teamsAccountId };
  const mail = queryMailCalendars(db).find(isAsked);
  if (mail === undefined) return undefined;
  const choices = mail.choices.map(({ mailAccountId }) => mailAccountId);
  return { kind: "mail", accountId: mail.mailAccountId, choices };
}
