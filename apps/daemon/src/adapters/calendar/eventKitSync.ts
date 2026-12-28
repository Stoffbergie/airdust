// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeCrypto from "node:crypto";

import { buildSenderVisual } from "@airdust/shared/senderVisual";

import { followNewUid } from "../../store/CalendarAttachedItems.ts";
import { rememberArrivedMeetings } from "../../store/MeetingOverlay.ts";
import { DAY_MS, sqlAll, sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { storeAccountsWithNames } from "../returningAccountNames.ts";
import type { EventKitExportedEvent, EventKitReadResult } from "./eventKitBridge.ts";
import { classifyCalendarTone, upsertEventKitCalendarAccount } from "./eventKitProjection.ts";
import { toInviteId } from "./inviteInbox.ts";

interface LocalCalendarOverrideRow {
  readonly deleted: number;
  readonly title: string | null;
  readonly description: string | null;
  readonly start_at: number | null;
  readonly end_at: number | null;
  readonly location_name: string | null;
  readonly provider_base: string | null;
}

/** Stretch of time read from Apple Calendar in one go. */
export interface CalendarWindow {
  readonly fromMs: number;
  readonly toMs: number;
}

/** What one read of Apple Calendar did to the store. */
export interface AppliedRead {
  readonly changed: boolean;
  /** Other dates may have changed too: the rest of a series, or where a removed event moved to. */
  readonly mayReachFurther: boolean;
}

const NOTHING_APPLIED: AppliedRead = { changed: false, mayReachFurther: false };

const EVENTKIT_UPSERT_SQL = `INSERT INTO calendar_events(
  id, account_id, source, calendar_id, calendar_label, provider_event_id, occurrence_key, ical_uid,
  title, description, start_at, end_at, day_of_month, start_hour, duration_minutes, is_all_day, is_long,
  organizer_name, organizer_email, rsvp_status, proposed_slot_label, rsvp_capability, invite_id,
  location_name, join_url, attendees_json, is_recurring, is_cancelled, can_edit, reminder_minutes,
  repeats, changed_at
) VALUES (?, ?, 'calendar', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'calendar_handoff', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  account_id = excluded.account_id, calendar_id = excluded.calendar_id, calendar_label = excluded.calendar_label,
  title = excluded.title, description = excluded.description, start_at = excluded.start_at,
  end_at = excluded.end_at, day_of_month = excluded.day_of_month, start_hour = excluded.start_hour,
  duration_minutes = excluded.duration_minutes, is_all_day = excluded.is_all_day, is_long = excluded.is_long,
  organizer_name = excluded.organizer_name, organizer_email = excluded.organizer_email,
  ical_uid = excluded.ical_uid, rsvp_status = excluded.rsvp_status,
  proposed_slot_label = excluded.proposed_slot_label,
  invite_id = excluded.invite_id, location_name = excluded.location_name,
  join_url = excluded.join_url, attendees_json = excluded.attendees_json,
  is_recurring = excluded.is_recurring, is_cancelled = excluded.is_cancelled, can_edit = excluded.can_edit,
  reminder_minutes = excluded.reminder_minutes, repeats = excluded.repeats, changed_at = excluded.changed_at`;

const CALENDARS_KEY = "calendars";

function fingerprint(value: unknown): string {
  return NodeCrypto.hash("sha1", JSON.stringify(value), "base64");
}

function toEventRowId(ev: EventKitExportedEvent): string {
  return `ek-${ev.providerEventId}-${ev.occurrenceKey}`;
}

interface StoredEventRow {
  readonly id: string;
  readonly account_id: string;
  readonly provider_event_id: string;
  readonly occurrence_key: string;
  readonly provider_start_at: number;
}

/** Names the calendar behind every row id in use. A hidden event has no row, only its kept edit. */
function listRowOwners(store: StoreDb, rows: ReadonlyArray<StoredEventRow>): Map<string, string> {
  const kept = sqlAll<{ readonly id: string; readonly account_id: string }>(
    store.db,
    `SELECT event_id AS id, json_extract(provider_base, '$[5]') AS account_id
     FROM local_calendar_overrides WHERE provider_base IS NOT NULL`,
  );
  return new Map([...kept, ...rows].map((row) => [row.id, row.account_id]));
}

/** Gives every event its row. A copy of the same event in a second calendar gets one of its own. */
function assignRowIds(owners: Map<string, string>, events: ReadonlyArray<EventKitExportedEvent>) {
  return events.map((ev) => {
    const sharedId = toEventRowId(ev);
    const ownId = `${sharedId}@${ev.accountId}`;
    const isShared = (owners.get(sharedId) ?? ev.accountId) !== ev.accountId;
    const id = isShared || owners.has(ownId) ? ownId : sharedId;
    owners.set(id, ev.accountId);
    return { ev, id, print: fingerprint(ev) };
  });
}

/**
 * Keeps one copy of an occurrence that a calendar holds twice: the one stored already, as a read of
 * other dates may find only that one. Otherwise the first, which is the one that edits go to.
 */
function keepOneCopy(
  entries: ReturnType<typeof assignRowIds>,
  applied: ReadonlyMap<string, string>,
): ReturnType<typeof assignRowIds> {
  const kept = new Map<string, (typeof entries)[number]>();
  for (const entry of entries) {
    const isStored = applied.get(entry.id) === entry.print;
    if (isStored || !kept.has(entry.id)) kept.set(entry.id, entry);
  }
  return [...kept.values()];
}

function deleteEventRow(store: StoreDb, eventRowId: string): void {
  store.db.prepare(`DELETE FROM calendar_events WHERE id = ?`).run(eventRowId);
}

function describeAttendees(ev: EventKitExportedEvent): string {
  return JSON.stringify(
    ev.attendees.map(({ role, ...attendee }) => ({
      ...attendee,
      ...buildSenderVisual(attendee.name),
      ...(role === "You" || role === "Room" ? { role } : {}),
    })),
  );
}

function describeProviderCopy(ev: EventKitExportedEvent): string {
  return JSON.stringify([
    ev.title,
    ev.notes,
    ev.startMs,
    ev.endMs,
    ev.location ?? "",
    ev.accountId,
  ]);
}

/** Older versions kept one edit for all copies of an event. Each copy gets it once, on upgrade. */
function shareKeptEdits(
  store: StoreDb,
  entries: ReadonlyArray<{ readonly ev: EventKitExportedEvent; readonly id: string }>,
): void {
  const share = store.db.prepare(
    `INSERT OR IGNORE INTO local_calendar_overrides(
       event_id, deleted, title, description, start_at, end_at, location_name, updated_at
     ) SELECT ?, deleted, title, description, start_at, end_at, location_name, updated_at
       FROM local_calendar_overrides
       WHERE event_id = ? AND provider_base IS NULL AND (deleted = 1 OR title IS NOT NULL)`,
  );
  for (const { ev, id } of entries) {
    const sharedId = toEventRowId(ev);
    if (id !== sharedId) share.run(id, sharedId);
  }
}

/**
 * Older versions kept edits in Airdust when Apple Calendar did not take them. Such an edit still
 * shows until the event is changed in Apple Calendar, which then wins.
 */
function resolveKeptEdit(
  store: StoreDb,
  eventRowId: string,
  ev: EventKitExportedEvent,
): LocalCalendarOverrideRow | undefined {
  const kept = sqlGet<LocalCalendarOverrideRow>(
    store.db,
    `SELECT deleted, title, description, start_at, end_at, location_name, provider_base
     FROM local_calendar_overrides WHERE event_id = ? AND (deleted = 1 OR title IS NOT NULL)`,
    eventRowId,
  );
  if (kept === undefined) return undefined;
  const providerCopy = describeProviderCopy(ev);
  if (kept.provider_base === null) {
    store.db
      .prepare(`UPDATE local_calendar_overrides SET provider_base = ? WHERE event_id = ?`)
      .run(providerCopy, eventRowId);
    return kept;
  }
  if (kept.provider_base === providerCopy) return kept;
  store.db.prepare(`DELETE FROM local_calendar_overrides WHERE event_id = ?`).run(eventRowId);
  return undefined;
}

function resolveEventKitFields(
  ev: EventKitExportedEvent,
  kept: LocalCalendarOverrideRow | undefined,
) {
  const startMs = kept?.start_at ?? ev.startMs;
  const endMs = kept?.end_at ?? ev.endMs;
  return {
    tone: classifyCalendarTone(ev),
    startMs,
    endMs,
    title: kept?.title ?? ev.title,
    notes: kept?.description ?? ev.notes,
    location: (kept === undefined ? ev.location : kept.location_name) ?? null,
    start: new Date(startMs),
    durationMinutes: Math.round((endMs - startMs) / 60_000),
  };
}

function describeState(ev: EventKitExportedEvent) {
  return [
    ev.isRecurring === true ? 1 : 0,
    ev.isCancelled === true ? 1 : 0,
    ev.canEdit === false ? 0 : 1,
    ev.reminderMinutes ?? null,
    ev.repeats ?? null,
    ev.changedMs ?? null,
  ];
}

function upsertEvent(
  store: StoreDb,
  insert: ReturnType<StoreDb["db"]["prepare"]>,
  ev: EventKitExportedEvent,
  eventRowId: string,
): void {
  const kept = resolveKeptEdit(store, eventRowId, ev);
  if (kept?.deleted === 1) {
    deleteEventRow(store, eventRowId);
    return;
  }
  const fields = resolveEventKitFields(ev, kept);
  followNewUid(store.db, eventRowId, ev.icalUid);
  insert.run(
    eventRowId,
    ev.accountId,
    fields.tone,
    ev.calendarTitle,
    ev.providerEventId,
    ev.occurrenceKey,
    ev.icalUid,
    fields.title,
    fields.notes,
    fields.startMs,
    fields.endMs,
    fields.start.getDate(),
    fields.start.getHours() + fields.start.getMinutes() / 60,
    fields.durationMinutes,
    ev.isAllDay ? 1 : 0,
    fields.endMs - fields.startMs > DAY_MS ? 1 : 0,
    ev.organizerName,
    ev.organizerEmail,
    ev.rsvpStatus,
    ev.rsvpStatus === "pending" && ev.isCancelled !== true ? toInviteId(ev) : null,
    fields.location,
    ev.url ?? null,
    describeAttendees(ev),
    ...describeState(ev),
  );
}

function listStoredRows(store: StoreDb): Array<StoredEventRow> {
  return sqlAll<StoredEventRow>(
    store.db,
    `SELECT id, account_id, provider_event_id, occurrence_key,
            COALESCE(json_extract(kept.provider_base, '$[2]'), calendar_events.start_at) AS provider_start_at
     FROM calendar_events LEFT JOIN local_calendar_overrides kept ON kept.event_id = id
     WHERE id LIKE 'ek-%'`,
  );
}

function findRemovedRowIds(
  rows: ReadonlyArray<StoredEventRow>,
  read: EventKitReadResult,
  window: CalendarWindow,
): Set<string> {
  const toEventKey = (accountId: string, providerEventId: string) =>
    `${accountId} ${providerEventId}`;
  const present = new Set(
    read.events.map((ev) => `${toEventKey(ev.accountId, ev.providerEventId)} ${ev.occurrenceKey}`),
  );
  const calendarIds = new Set(read.calendars.map((calendar) => calendar.accountId));
  const singleEvents = new Set(
    read.events
      .filter((ev) => ev.isRecurring === false)
      .map((ev) => toEventKey(ev.accountId, ev.providerEventId)),
  );
  const removed = rows.filter((row) => {
    const eventKey = toEventKey(row.account_id, row.provider_event_id);
    if (present.has(`${eventKey} ${row.occurrence_key}`)) return false;
    if (!calendarIds.has(row.account_id)) return true;
    const wasRead = row.provider_start_at >= window.fromMs && row.provider_start_at < window.toMs;
    return singleEvents.has(eventKey) || wasRead;
  });
  return new Set(removed.map((row) => row.id));
}

function replaceCalendars(store: StoreDb, read: EventKitReadResult): void {
  const present = new Set(read.calendars.map((calendar) => calendar.accountId));
  storeAccountsWithNames(store, "calendar", {
    presentIds: present,
    storeAccounts: () => {
      for (const calendar of read.calendars) upsertEventKitCalendarAccount(store, calendar);
    },
  });
  const known = sqlAll<{ readonly id: string }>(
    store.db,
    `SELECT id FROM accounts WHERE source = 'calendar'`,
  );
  for (const account of known) {
    if (!present.has(account.id)) {
      store.db.prepare(`DELETE FROM accounts WHERE id = ?`).run(account.id);
    }
  }
}

/**
 * Brings the store in line with one read of Apple Calendar. Only what differs from the last read is
 * written, and only events that start inside the window can be removed.
 */
export function applyEventKitRead(
  store: StoreDb,
  read: EventKitReadResult,
  options: { readonly window: CalendarWindow; readonly applied: Map<string, string> },
): AppliedRead {
  const { window, applied } = options;
  if (read.calendars.length === 0) return NOTHING_APPLIED;
  const calendarsPrint = fingerprint(read.calendars);
  const calendarsChanged = applied.get(CALENDARS_KEY) !== calendarsPrint;
  const storedRows = listStoredRows(store);
  const removedIds = findRemovedRowIds(storedRows, read, window);
  const keptRows = storedRows.filter((row) => !removedIds.has(row.id));
  const entries = assignRowIds(listRowOwners(store, keptRows), read.events);
  const changed = keepOneCopy(entries, applied).filter(
    (entry) => removedIds.has(entry.id) || applied.get(entry.id) !== entry.print,
  );
  if (!calendarsChanged && changed.length === 0 && removedIds.size === 0) return NOTHING_APPLIED;

  store.transaction(() => {
    rememberArrivedMeetings(store.db);
    if (calendarsChanged) replaceCalendars(store, read);
    const insert = store.db.prepare(EVENTKIT_UPSERT_SQL);
    for (const id of removedIds) deleteEventRow(store, id);
    shareKeptEdits(store, changed);
    for (const { ev, id } of changed) upsertEvent(store, insert, ev, id);
  });
  applied.set(CALENDARS_KEY, calendarsPrint);
  for (const id of removedIds) applied.delete(id);
  for (const { id, print } of changed) applied.set(id, print);
  store.bumpRevision();
  const seriesChanged = changed.some(({ ev }) => ev.isRecurring === true);
  return { changed: true, mayReachFurther: seriesChanged || removedIds.size > 0 };
}
