// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import * as Schema from "effect/Schema";

import type { DraftEventView } from "@airdust/contracts";
import { KnownFailure } from "@airdust/shared/app/knownFailure";

import { readKept } from "../../../../store/keptReads.ts";
import { parseJsonSafe, sqlGet } from "../../../../store/queryRows.ts";
import { findCurrentEventId } from "../../../calendar/store/CalendarQueries.ts";
import { findChangeableEvent, isSameTime } from "../../../calendar/store/changeableEvent.ts";
import { queryMailCalendars } from "../../../calendar/store/MailMeetingQueries.ts";
import { SeenEvent } from "../../../calendar/store/meetingPayload.ts";
import { queryMeetingCalendars } from "../../../calendar/store/MeetingQueries.ts";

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

/**
 * The accounts that can invite the people of a calendar, when the person has to choose one. That is
 * also so with only one left, when the draft was not written for that one.
 */
function listSenders(
  db: DatabaseSync,
  calendarId: string,
  senderId: string | undefined,
): DraftEventView["senders"] {
  const route = findInviteRoute(db, calendarId);
  if (route === undefined) return undefined;
  const hasChoice = route.kind === "mail" && route.choices.length > 0;
  const ids = hasChoice ? route.choices : [route.accountId];
  if (ids.length === 1 && ids[0] === senderId) return undefined;
  return ids.map((mailAccountId) => ({ mailAccountId, address: readAddress(db, mailAccountId) }));
}

function readAddress(db: DatabaseSync, accountId: string): string {
  const sql = `SELECT address FROM accounts WHERE id = ?`;
  return sqlGet<{ readonly address: string }>(db, sql, accountId)?.address ?? "";
}

/** Describes the event of a draft for the window. */
export function describeDraftEvent(
  db: DatabaseSync,
  draft: {
    readonly account_id: string;
    readonly event_json: string | null;
    readonly to_json: string;
  },
): DraftEventView | undefined {
  const event = parseDraftEvent(draft.event_json);
  if (event === undefined) return undefined;
  const calendarId = draft.account_id;
  const isInviting = draft.to_json !== "[]" && event.changes === undefined;
  const { startAt, endAt, isAllDay, locationName, withCall, changes } = event;
  return {
    calendarName: nameCalendar(db, calendarId),
    startAt,
    endAt,
    isAllDay,
    locationName,
    withCall,
    senderId: event.senderId,
    senders: isInviting ? listSenders(db, calendarId, event.senderId) : undefined,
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

/** Lists how each calendar invites people, of those Airdust knows an account for. */
function listInviteRoutes(db: DatabaseSync): ReadonlyMap<string, InviteRoute> {
  const teams = queryMeetingCalendars(db);
  const mail = queryMailCalendars(db, teams);
  return new Map<string, InviteRoute>([
    ...mail.map(({ calendarAccountId, mailAccountId, choices }) => {
      const choiceIds = choices.map((choice) => choice.mailAccountId);
      return [
        calendarAccountId,
        { kind: "mail", accountId: mailAccountId, choices: choiceIds },
      ] as const;
    }),
    ...teams
      .toReversed()
      .map(
        ({ calendarAccountId, teamsAccountId }) =>
          [calendarAccountId, { kind: "teams", accountId: teamsAccountId }] as const,
      ),
  ]);
}

/** Finds how a calendar invites people, or nothing when Airdust knows no account to do it from. */
export function findInviteRoute(db: DatabaseSync, calendarId: string): InviteRoute | undefined {
  return listInviteRoutes(db).get(calendarId);
}

/** Finds how a calendar invites people, and goes through all events again only after a change. */
export function findKeptInviteRoute(db: DatabaseSync, calendarId: string): InviteRoute | undefined {
  return readKept(db, "inviteRoutes", () => listInviteRoutes(db)).get(calendarId);
}

/** Keeps who the person chose to invite the people of a draft from. */
export function chooseDraftSender(
  db: DatabaseSync,
  { inboxId, senderId }: { readonly inboxId: string; readonly senderId: string },
): void {
  const row = sqlGet<{ readonly account_id: string }>(
    db,
    `SELECT account_id FROM drafts
     WHERE inbox_id = ? AND state = 'pending_review' AND event_json IS NOT NULL`,
    inboxId,
  );
  if (row === undefined) throw new KnownFailure("This draft was already approved or discarded");
  if (!canInviteFrom(findInviteRoute(db, row.account_id), senderId)) {
    throw new KnownFailure("This calendar cannot invite people from that address");
  }
  db.prepare(
    `UPDATE drafts SET event_json = json_set(event_json, '$.senderId', ?1), updated_at = ?2,
       account_address = (SELECT address FROM accounts WHERE id = ?1)
     WHERE inbox_id = ?3`,
  ).run(senderId, Date.now(), inboxId);
}
