import type { DatabaseSync } from "node:sqlite";

import * as Schema from "effect/Schema";

import type { DraftEventView } from "@airdust/contracts";

import { queryMailCalendars } from "./MailMeetingQueries.ts";
import { queryMeetingCalendars } from "./MeetingQueries.ts";
import { parseJsonSafe, sqlGet } from "./queryRows.ts";

/** What a draft keeps of its event. The calendar, title, people and notes are in the draft itself. */
export const DraftEvent = Schema.Struct({
  startAt: Schema.Number,
  endAt: Schema.Number,
  isAllDay: Schema.Boolean,
  locationName: Schema.String,
  withCall: Schema.Boolean,
  /** Who mails the people, when the calendar has more than one account to choose from. */
  mailAccountId: Schema.optional(Schema.String),
});
export type DraftEvent = typeof DraftEvent.Type;

const isDraftEvent = Schema.is(DraftEvent);

export function parseDraftEvent(eventJson: string | null): DraftEvent | undefined {
  const event = parseJsonSafe<unknown>(eventJson ?? "", undefined);
  return isDraftEvent(event) ? event : undefined;
}

/** Describes the event of a draft for the window. */
export function describeDraftEvent(
  db: DatabaseSync,
  { calendarId, eventJson }: { readonly calendarId: string; readonly eventJson: string | null },
): DraftEventView | undefined {
  const event = parseDraftEvent(eventJson);
  if (event === undefined) return undefined;
  const calendar = sqlGet<{ readonly display_name: string }>(
    db,
    `SELECT display_name FROM accounts WHERE id = ?`,
    calendarId,
  );
  const { startAt, endAt, isAllDay, locationName, withCall } = event;
  const calendarName = calendar?.display_name ?? "";
  return { calendarName, startAt, endAt, isAllDay, locationName, withCall };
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
