// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import * as Schema from "effect/Schema";

import { parseJsonSafe, sqlAll } from "../../../store/queryRows.ts";
import { isOtherCallKey, listCallKeys, readCallKey } from "../../links/callKey.ts";
import { moveAttachedItems } from "./CalendarAttachedItems.ts";
import {
  CATCH_UP_MS,
  CreatePayload,
  isAppleUid,
  isChange,
  type MeetingContent,
  MEETING_KINDS,
  toSeriesUid,
} from "./meetingPayload.ts";

const isCreate = Schema.is(CreatePayload);

/** How far the clocks of this Mac and of the calendar server may be apart. */
const CLOCK_SLACK_MS = 60_000;

interface MadeRow {
  readonly id: string;
  readonly created_at: number;
  readonly payload_json: string;
}

interface CalendarCopy {
  readonly ical_uid: string;
  readonly title: string;
  readonly start_at: number;
  readonly description: string;
  readonly join_url: string | null;
  readonly location_name: string | null;
  readonly changed_at: number | null;
}

/**
 * The titles and times a new meeting had before Apple Calendar knew it, also while a change is
 * sent.
 */
function listStates(
  db: DatabaseSync,
  { meeting, target }: CreatePayload,
): Array<Pick<MeetingContent, "title" | "startAt">> {
  const changes = sqlAll<{ readonly payload_json: string }>(
    db,
    `SELECT payload_json FROM outbox
     WHERE kind = ? AND state IN ('dispatching', 'uncertain', 'confirmed')
       AND payload_json ->> '$.target.eventId' = ?
     ORDER BY created_at, rowid`,
    MEETING_KINDS.change,
    target.eventId,
  );
  let latest = { title: meeting.title, startAt: meeting.startAt };
  const states = [latest];
  for (const { payload_json } of changes) {
    const payload = parseJsonSafe<unknown>(payload_json, undefined);
    if (!isChange(payload)) continue;
    const { title = latest.title, startAt = latest.startAt } = payload.change;
    latest = { title, startAt };
    states.push(latest);
  }
  return states;
}

/** Events of the person's own that came into this calendar since, and that no other row made. */
function listNewCopies(db: DatabaseSync, row: MadeRow, calendarAccountId: string) {
  return sqlAll<CalendarCopy>(
    db,
    `SELECT ical_uid, title, start_at, description, join_url, location_name, changed_at
     FROM calendar_events
     WHERE account_id = ? AND can_edit = 1 AND (changed_at IS NULL OR changed_at >= ?)
       AND lower(ical_uid) NOT IN (
         SELECT lower(payload_json ->> '$.made.icalUid') FROM outbox
         WHERE kind = ? AND payload_json ->> '$.made.icalUid' IS NOT NULL)
     ORDER BY changed_at`,
    calendarAccountId,
    row.created_at - CLOCK_SLACK_MS,
    MEETING_KINDS.create,
  ).filter((copy) => isAppleUid(copy.ical_uid));
}

const listCopyKeys = (copy: CalendarCopy) =>
  listCallKeys([copy.join_url, copy.location_name, copy.description].join(" "));

function findCopy(
  db: DatabaseSync,
  row: MadeRow,
  payload: CreatePayload,
): CalendarCopy | undefined {
  const copies = listNewCopies(db, row, payload.meeting.calendarAccountId);
  if (copies.length === 0) return undefined;
  const madeKey = readCallKey(payload.made?.joinUrl);
  if (madeKey !== undefined) {
    const sameCall = copies.find((copy) => listCopyKeys(copy).includes(madeKey));
    if (sameCall !== undefined) return sameCall;
  }
  const states = listStates(db, payload);
  const isSameMeeting = (copy: CalendarCopy) =>
    states.some(({ title, startAt }) => copy.title === title && copy.start_at === startAt);
  const { locationName, description } = payload.meeting;
  const typedKeys = listCallKeys(`${locationName} ${description}`);
  const isOtherMeeting = (copy: CalendarCopy) =>
    listCopyKeys(copy)
      .filter((key) => !typedKeys.includes(key))
      .some((key) => madeKey === undefined || isOtherCallKey(key, madeKey));
  return copies.find(
    (copy) => copy.changed_at !== null && isSameMeeting(copy) && !isOtherMeeting(copy),
  );
}

/**
 * Apple Calendar gives an Exchange event an id of its own, which Teams does not know. So a new
 * meeting is found there by its call, or else by its title and time, and is known by the id of
 * Apple Calendar from then on, also in what was sent about it before.
 */
export function adoptCalendarIds(db: DatabaseSync): void {
  const rows = sqlAll<MadeRow>(
    db,
    `SELECT id, created_at, payload_json FROM outbox
     WHERE kind = ? AND state <> 'cancelled' AND updated_at > ?
       AND payload_json ->> '$.made' IS NOT NULL AND payload_json ->> '$.hasArrived' IS NULL`,
    MEETING_KINDS.create,
    Date.now() - CATCH_UP_MS,
  );
  for (const row of rows) {
    const payload = parseJsonSafe<unknown>(row.payload_json, undefined);
    if (!isCreate(payload) || isAppleUid(payload.made?.icalUid ?? "")) continue;
    const copy = findCopy(db, row, payload);
    if (copy === undefined) continue;
    const { eventId } = payload.target;
    db.prepare(
      `UPDATE outbox SET payload_json = json_set(payload_json, '$.made.icalUid', ?) WHERE id = ?`,
    ).run(copy.ical_uid, row.id);
    db.prepare(
      `UPDATE outbox SET payload_json =
         json_set(payload_json, '$.target.icalUid', ?, '$.target.seriesUid', ?)
       WHERE kind IN (?, ?) AND payload_json ->> '$.target.eventId' = ?`,
    ).run(
      copy.ical_uid,
      toSeriesUid(copy.ical_uid),
      MEETING_KINDS.change,
      MEETING_KINDS.cancel,
      eventId,
    );
    moveAttachedItems(db, payload.made?.icalUid ?? eventId, copy.ical_uid);
  }
}
