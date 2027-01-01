// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import type { CalendarAttendeeView } from "@airdust/contracts";

import { readKept } from "../../../store/keptReads.ts";
import { parseJsonSafe } from "../../../store/queryRows.ts";
import {
  isReadable,
  type MeetingGuest,
  readScopedCalendarFilter,
  toEventKey,
} from "../../agents/scoped/ScopedEvents.ts";
import type { TimeRange } from "../../search/searchTimeWords.ts";
import { type CalendarRowSql, listAllCalendarRows } from "./CalendarQueries.ts";
import { readNextOverlayExpiryMs } from "./MeetingOverlay.ts";

/** An event with who else is in it. */
interface EventGuests {
  readonly row: Pick<CalendarRowSql, "account_id" | "calendar_id" | "start_at" | "end_at">;
  readonly guests: ReadonlyArray<MeetingGuest>;
}

/** Reads who else is in an event, without rooms. */
function readGuests(row: CalendarRowSql): ReadonlyArray<MeetingGuest> {
  const attendees = parseJsonSafe<ReadonlyArray<CalendarAttendeeView>>(row.attendees_json, []);
  const own = attendees.find(({ role }) => role === "You")?.email.toLowerCase();
  const organizer = { name: row.organizer_name, email: row.organizer_email };
  const others = attendees.filter(({ role }) => role !== "You" && role !== "Room");
  return [organizer, ...others]
    .filter(
      ({ name, email }) =>
        name + email !== "" && name !== "You" && (email === "" || email.toLowerCase() !== own),
    )
    .map(({ name, email }) => ({ name, email }));
}

/** Reads who is in every event, earliest first. */
function readGuestsOfAllEvents(db: DatabaseSync): ReadonlyArray<EventGuests> {
  return listAllCalendarRows(db)
    .filter((row) => row.is_unsent !== 1)
    .map((row) => ({ row, key: toEventKey(row) }))
    .toSorted((a, b) => a.row.start_at - b.row.start_at || a.key.localeCompare(b.key))
    .map(({ row }) => {
      const { account_id, calendar_id, start_at, end_at } = row;
      return { row: { account_id, calendar_id, start_at, end_at }, guests: readGuests(row) };
    });
}

/** Lists the other people in the meetings of a time range once, with rooms left out. */
export function listMeetingGuests(
  db: DatabaseSync,
  accountIds: ReadonlyArray<string>,
  range: TimeRange,
): ReadonlyArray<MeetingGuest> {
  const filter = readScopedCalendarFilter(db);
  if (filter.isOff || filter.allowedTones?.length === 0) return [];
  const events = readKept(
    db,
    "guests",
    () => readGuestsOfAllEvents(db),
    () => readNextOverlayExpiryMs(db, Date.now()),
  );
  const guests = events
    .filter(({ row }) => row.start_at < range.toMs && row.end_at > range.fromMs)
    .filter(({ row }) => isReadable(row, accountIds, filter))
    .flatMap((event) => event.guests);
  return [...new Map(guests.map((guest) => [`${guest.name}\n${guest.email}`, guest])).values()];
}
