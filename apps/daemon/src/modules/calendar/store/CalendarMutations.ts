// @effect-diagnostics nodeBuiltinImport:off globalDate:off cryptoRandomUUID:off
import * as NodeCrypto from "node:crypto";

import type {
  CalendarEventMutationInput,
  CalendarTone,
  NewCalendarRepeat,
  RsvpStatus,
} from "@airdust/contracts";
import { KnownFailure, requireThat } from "@airdust/shared/app/knownFailure";

import { DAY_MS, sqlGet } from "../../../store/queryRows.ts";
import type { StoreDb } from "../../../store/StoreDb.ts";
import { dropAttachedItems } from "./CalendarAttachedItems.ts";
import { queryRsvpHorizon } from "./CalendarHorizonQuery.ts";

function recordRsvpOverride(
  store: StoreDb,
  eventId: string,
  status: RsvpStatus,
  proposedSlotLabel: string | undefined,
): void {
  store.db
    .prepare(
      `INSERT INTO local_calendar_overrides(event_id, rsvp_status, proposed_slot_label, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(event_id) DO UPDATE SET
         rsvp_status = excluded.rsvp_status,
         proposed_slot_label = excluded.proposed_slot_label,
         updated_at = excluded.updated_at`,
    )
    .run(eventId, status, proposedSlotLabel ?? null, Date.now());
}

/** Atomically updates RSVP response state and stages an outbox intent (zero remote sends). */
export function setCalendarRsvp(
  store: StoreDb,
  options: {
    readonly inviteId: string;
    readonly status: RsvpStatus;
    readonly proposedSlotLabel?: string | undefined;
    readonly nowMs?: number | undefined;
    readonly useUtc?: boolean | undefined;
  },
): void {
  const row = sqlGet<{ readonly id: string; readonly account_id: string; readonly title: string }>(
    store.db,
    `SELECT id, account_id, title FROM calendar_events WHERE invite_id = ? LIMIT 1`,
    options.inviteId,
  );
  if (row === undefined) return;
  let resolvedProposedLabel = options.status === "proposed" ? options.proposedSlotLabel : undefined;
  if (options.status === "proposed" && resolvedProposedLabel === undefined) {
    const horizon = queryRsvpHorizon(
      store.db,
      options.inviteId,
      options.nowMs ?? Date.now(),
      options.useUtc ?? true,
    );
    resolvedProposedLabel = horizon?.suggestedSlot?.label;
  }
  store.transaction(() => {
    store.db
      .prepare(
        `UPDATE calendar_events SET rsvp_status = ?, proposed_slot_label = ? WHERE invite_id = ?`,
      )
      .run(options.status, resolvedProposedLabel ?? null, options.inviteId);
    recordRsvpOverride(store, row.id, options.status, resolvedProposedLabel);
    store.db.prepare(`UPDATE inbox_items SET rev = rev + 1 WHERE id = ?`).run(options.inviteId);
    store.stageOutboxAction({
      opId: `rsvp-${options.inviteId}-${options.status}-${String(Date.now())}`,
      accountId: row.account_id,
      accountAddress: row.title,
      kind: "calendar_rsvp",
      summary:
        options.status === "proposed" && resolvedProposedLabel !== undefined
          ? `Propose ${resolvedProposedLabel} for ${row.title}`
          : `RSVP ${options.status} for ${row.title}`,
      payload: { ...options, proposedSlotLabel: resolvedProposedLabel },
      forceNoSend: true,
    });
  });
}

interface CalendarEventFields {
  readonly accountId: string;
  readonly calendarId: CalendarTone;
  readonly calendarLabel: string;
  readonly title: string;
  readonly description: string;
  readonly startAt: number;
  readonly endAt: number;
  readonly isAllDay: boolean;
  readonly locationName: string | null;
  readonly reminderMinutes: number | null;
  readonly repeats?: NewCalendarRepeat | undefined;
}

function loadEventFields(store: StoreDb, eventId: string): CalendarEventFields {
  const row = sqlGet<{
    readonly account_id: string;
    readonly calendar_id: string;
    readonly calendar_label: string;
    readonly title: string;
    readonly description: string;
    readonly start_at: number;
    readonly end_at: number;
    readonly is_all_day: number;
    readonly location_name: string | null;
    readonly reminder_minutes: number | null;
  }>(
    store.db,
    `SELECT account_id, calendar_id, calendar_label, title, description, start_at, end_at,
            is_all_day, location_name, reminder_minutes
     FROM calendar_events WHERE id = ?`,
    eventId,
  );
  if (row === undefined) throw new KnownFailure("This event is no longer in your calendar");
  return {
    accountId: row.account_id,
    calendarId: row.calendar_id as CalendarTone,
    calendarLabel: row.calendar_label,
    title: row.title,
    description: row.description,
    startAt: row.start_at,
    endAt: row.end_at,
    isAllDay: row.is_all_day === 1,
    locationName: row.location_name,
    reminderMinutes: row.reminder_minutes,
  };
}

/** The calendar an event can be saved in: the one asked for, or else the first that can be changed. */
export function resolveCalendarAccount(
  store: StoreDb,
  accountId: string | undefined,
): Pick<CalendarEventFields, "accountId" | "calendarId" | "calendarLabel"> {
  const account = sqlGet<{
    readonly id: string;
    readonly source: string;
    readonly display_name: string;
    readonly is_personal: number;
  }>(
    store.db,
    `SELECT id, source, display_name, is_personal FROM accounts
     WHERE source IN ('calendar', 'teams') AND id = COALESCE(?, id) AND enabled = 1
       AND json_extract(meta_json, '$.readOnly') IS NOT 1
     ORDER BY source ASC, is_personal ASC, seq ASC LIMIT 1`,
    accountId ?? null,
  );
  requireThat(account !== undefined, "This calendar is switched off, gone or cannot be changed");
  const ownTone = account.is_personal === 1 ? "personal" : "work";
  const calendarId = account.source === "teams" ? "teams" : ownTone;
  return { accountId: account.id, calendarId, calendarLabel: account.display_name };
}

const NEW_EVENT_FIELDS: CalendarEventFields = {
  accountId: "",
  calendarId: "work",
  calendarLabel: "",
  title: "",
  description: "",
  startAt: Number.NaN,
  endAt: Number.NaN,
  isAllDay: false,
  locationName: null,
  reminderMinutes: 15,
};

function startNewEvent(store: StoreDb, input: CalendarEventMutationInput): CalendarEventFields {
  return {
    ...NEW_EVENT_FIELDS,
    ...resolveCalendarAccount(store, input.accountId),
    reminderMinutes: input.isAllDay === true ? null : NEW_EVENT_FIELDS.reminderMinutes,
  };
}

/** Completes a change with the current values of the event and checks that it makes sense. */
export function mergeEventFields(
  store: StoreDb,
  input: CalendarEventMutationInput,
): CalendarEventFields {
  const current =
    input.id === undefined ? startNewEvent(store, input) : loadEventFields(store, input.id);
  const given = Object.fromEntries(
    Object.entries(input).filter(([, value]) => value !== undefined),
  ) as Partial<CalendarEventFields>;
  const isLocalMove = input.id?.startsWith("ev-local-") && input.accountId !== undefined;
  const calendar = isLocalMove
    ? resolveCalendarAccount(store, input.accountId)
    : { accountId: current.accountId };
  const merged = { ...current, ...given, ...calendar };
  if (merged.title.trim() === "") throw new KnownFailure("Give the event a title");
  requireThat(merged.endAt >= merged.startAt, "The event has to end after it starts");
  return {
    ...merged,
    title: merged.title.trim(),
    locationName: merged.locationName === "" ? null : merged.locationName,
  };
}

const UPSERT_LOCAL_EVENT_SQL = `INSERT INTO calendar_events(
  id, account_id, source, calendar_id, calendar_label, provider_event_id, occurrence_key,
  ical_uid, title, description, start_at, end_at, day_of_month, start_hour,
  duration_minutes, is_all_day, is_long, organizer_name, organizer_email,
  rsvp_status, rsvp_capability, location_name, reminder_minutes,
  is_recurring, repeats
) VALUES (?, ?, 'calendar', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'You', '', 'accepted', 'calendar_handoff', ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  account_id = excluded.account_id, occurrence_key = excluded.occurrence_key,
  title = excluded.title, calendar_id = excluded.calendar_id, calendar_label = excluded.calendar_label,
  start_at = excluded.start_at, end_at = excluded.end_at, day_of_month = excluded.day_of_month,
  start_hour = excluded.start_hour, duration_minutes = excluded.duration_minutes,
  is_all_day = excluded.is_all_day, is_long = excluded.is_long,
  location_name = excluded.location_name, reminder_minutes = excluded.reminder_minutes,
  description = excluded.description,
  is_recurring = MAX(is_recurring, excluded.is_recurring),
  repeats = COALESCE(repeats, excluded.repeats)`;

function recordEditOverride(store: StoreDb, eventId: string, fields: CalendarEventFields): void {
  store.db
    .prepare(
      `INSERT INTO local_calendar_overrides(
         event_id, deleted, title, description, start_at, end_at, calendar_id, location_name, updated_at
       ) VALUES (?, 0, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(event_id) DO UPDATE SET
         deleted = 0, title = excluded.title, description = excluded.description,
         start_at = excluded.start_at, end_at = excluded.end_at, calendar_id = excluded.calendar_id,
         location_name = excluded.location_name, updated_at = excluded.updated_at`,
    )
    .run(
      eventId,
      fields.title,
      fields.description,
      fields.startAt,
      fields.endAt,
      fields.calendarId,
      fields.locationName,
      Date.now(),
    );
}

function writeLocalEvent(store: StoreDb, id: string, fields: CalendarEventFields): void {
  const start = new Date(fields.startAt);
  store.db
    .prepare(UPSERT_LOCAL_EVENT_SQL)
    .run(
      id,
      fields.accountId,
      fields.calendarId,
      fields.calendarLabel,
      id,
      `orig:${String(fields.startAt)}`,
      `${id}@airdust.local`,
      fields.title,
      fields.description,
      fields.startAt,
      fields.endAt,
      start.getUTCDate(),
      start.getUTCHours() + start.getUTCMinutes() / 60,
      Math.max(0, Math.round((fields.endAt - fields.startAt) / 60_000)),
      fields.isAllDay ? 1 : 0,
      fields.endAt - fields.startAt > DAY_MS ? 1 : 0,
      fields.locationName,
      fields.reminderMinutes,
      fields.repeats === undefined ? 0 : 1,
      fields.repeats ?? null,
    );
  recordEditOverride(store, id, fields);
}

const LATER_SAMPLE_DATES = 12;

/** Writes the next dates of a new repeating event, which Calendar does for real events. */
function writeLaterDates(store: StoreDb, id: string, fields: CalendarEventFields): void {
  for (let count = 1; count <= LATER_SAMPLE_DATES; count += 1) {
    const start = new Date(fields.startAt);
    if (fields.repeats === "monthly") start.setUTCMonth(start.getUTCMonth() + count);
    else start.setUTCDate(start.getUTCDate() + count * (fields.repeats === "weekly" ? 7 : 14));
    const isSameDay = start.getUTCDate() === new Date(fields.startAt).getUTCDate();
    if (fields.repeats === "monthly" && !isSameDay) continue;
    const endAt = start.getTime() + fields.endAt - fields.startAt;
    writeLocalEvent(store, `${id}-${String(count)}`, {
      ...fields,
      startAt: start.getTime(),
      endAt,
    });
  }
}

/** Creates or changes an event in the store alone. Used with the UTC sample data. */
export function upsertLocalCalendarEvent(
  store: StoreDb,
  input: CalendarEventMutationInput,
): string {
  const fields = mergeEventFields(store, input);
  const id = input.id ?? `ev-local-${NodeCrypto.randomUUID().slice(0, 8)}`;
  store.transaction(() => {
    writeLocalEvent(store, id, fields);
    if (input.id === undefined && fields.repeats !== undefined) writeLaterDates(store, id, fields);
    store.db
      .prepare(`UPDATE inbox_items SET account_id = ?, account_label = ? WHERE target_id = ?`)
      .run(fields.accountId, fields.calendarLabel, id);
  });
  store.bumpRevision();
  return id;
}

/** Deletes a local calendar event (`06e`) and records a tombstone so sync will not resurrect it. */
export function deleteLocalCalendarEvent(store: StoreDb, eventId: string): void {
  store.transaction(() => {
    dropAttachedItems(store.db, eventId);
    store.db.prepare(`DELETE FROM calendar_events WHERE id = ?`).run(eventId);
    store.db.prepare(`DELETE FROM inbox_items WHERE target_id = ?`).run(eventId);
    store.db
      .prepare(
        `INSERT INTO local_calendar_overrides(event_id, deleted, updated_at)
         VALUES (?, 1, ?)
         ON CONFLICT(event_id) DO UPDATE SET deleted = 1, updated_at = excluded.updated_at`,
      )
      .run(eventId, Date.now());
  });
  store.bumpRevision();
}
