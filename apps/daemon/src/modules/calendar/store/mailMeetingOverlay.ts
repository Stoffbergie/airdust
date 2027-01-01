import type { DatabaseSync } from "node:sqlite";

import type { CalendarAttendeeView } from "@airdust/contracts";
import { buildSenderVisual } from "@airdust/shared/people/senderVisual";

import { parseJsonSafe, sqlAll } from "../../../store/queryRows.ts";
import type { CalendarRowSql } from "./CalendarQueries.ts";
import { loadMailMeetings, type MailGuest } from "./MailMeetings.ts";
import { MAIL_MEETING_KINDS, toSeriesUid } from "./meetingPayload.ts";

interface Invited {
  readonly senderId: string;
  readonly guests: ReadonlyArray<MailGuest>;
}

function describeGuests(guests: ReadonlyArray<MailGuest>): string {
  const attendees: ReadonlyArray<CalendarAttendeeView> = guests.map(({ name, email, answer }) => ({
    name: name || email,
    email,
    ...buildSenderVisual(name || email),
    responseStatus: answer ?? "pending",
  }));
  return JSON.stringify(attendees);
}

/** Lists who an event was made for while their invite did not go out yet. */
function listUninvited(db: DatabaseSync): {
  readonly byId: ReadonlyMap<string, Invited>;
  readonly byUid: ReadonlyMap<string, Invited>;
} {
  const rows = sqlAll<{
    readonly id: string;
    readonly calendarAccountId: string | null;
    readonly icalUid: string | null;
    readonly senderId: string;
    readonly people: string;
  }>(
    db,
    `SELECT payload_json ->> '$.target.eventId' AS id,
       payload_json ->> '$.meeting.calendarAccountId' AS calendarAccountId,
       payload_json ->> '$.made.icalUid' AS icalUid,
       account_id AS senderId,
       payload_json -> '$.meeting.people' AS people
     FROM outbox WHERE kind = ? AND state NOT IN ('confirmed', 'cancelled')`,
    MAIL_MEETING_KINDS.create,
  );
  const byId = new Map<string, Invited>();
  const byUid = new Map<string, Invited>();
  for (const { id, calendarAccountId, icalUid, senderId, people } of rows) {
    const invited = { senderId, guests: parseJsonSafe(people, []) };
    byId.set(id, invited);
    if (calendarAccountId && icalUid) {
      byUid.set(`${calendarAccountId} ${toSeriesUid(icalUid)}`, invited);
    }
  }
  return { byId, byUid };
}

/**
 * Adds the people who were invited by mail, with their answers. Apple Calendar cannot be given
 * people, so it shows such an event as one without any.
 */
export function loadMailGuests(db: DatabaseSync): (row: CalendarRowSql) => CalendarRowSql {
  const meetings = loadMailMeetings(db);
  const uninvited = listUninvited(db);
  if (meetings.size === 0 && uninvited.byId.size === 0) return (row) => row;
  const addresses = new Map(
    sqlAll<{ readonly id: string; readonly address: string }>(
      db,
      `SELECT id, address FROM accounts WHERE source = 'mail'`,
    ).map(({ id, address }) => [id, address]),
  );
  return (row) => {
    const uidKey = `${row.account_id} ${toSeriesUid(row.ical_uid)}`;
    const told = meetings.get(uidKey);
    const invited = told
      ? { ...told, senderId: told.mailAccountId }
      : (uninvited.byId.get(row.id) ?? uninvited.byUid.get(uidKey));
    if (invited === undefined || invited.guests.length === 0) return row;
    return {
      ...row,
      organizer_name: "You",
      organizer_email: addresses.get(invited.senderId) ?? "",
      attendees_json: describeGuests(invited.guests),
    };
  };
}
