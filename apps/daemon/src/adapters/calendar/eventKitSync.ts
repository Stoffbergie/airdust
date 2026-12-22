// @effect-diagnostics nodeBuiltinImport:off globalDate:off
import * as NodeCrypto from "node:crypto";

import { sqlAll } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import type { EventKitExportedEvent, EventKitReadResult } from "./eventKitBridge.ts";
import {
  classifyCalendarTone,
  ensureEventKitAccount,
  type LocalCalendarOverrideRow,
  syncEventKitInviteProjection,
  upsertEventKitCalendarAccount,
} from "./eventKitProjection.ts";

/** Stretch of time read from Apple Calendar in one go. */
export interface CalendarWindow {
  readonly fromMs: number;
  readonly toMs: number;
}

/** What one read of Apple Calendar did to the store. */
export interface AppliedRead {
  readonly changed: boolean;
  /** Other dates than the ones read may have changed too, such as where a removed event moved to. */
  readonly mayReachFurther: boolean;
}

const NOTHING_APPLIED: AppliedRead = { changed: false, mayReachFurther: false };

const EVENTKIT_UPSERT_SQL = `INSERT INTO calendar_events(
  id, account_id, source, calendar_id, calendar_label, provider_event_id, occurrence_key, ical_uid,
  title, description, start_at, end_at, day_of_month, start_hour, duration_minutes, is_all_day, is_long,
  organizer_name, organizer_email, rsvp_status, proposed_slot_label, rsvp_capability, invite_id,
  location_name, join_url, attendees_json
) VALUES (?, ?, 'calendar', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'calendar_handoff', ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  account_id = excluded.account_id, calendar_id = excluded.calendar_id, calendar_label = excluded.calendar_label,
  title = excluded.title, description = excluded.description, start_at = excluded.start_at,
  end_at = excluded.end_at, day_of_month = excluded.day_of_month, start_hour = excluded.start_hour,
  duration_minutes = excluded.duration_minutes, is_all_day = excluded.is_all_day, is_long = excluded.is_long,
  organizer_name = excluded.organizer_name, organizer_email = excluded.organizer_email,
  ical_uid = excluded.ical_uid, rsvp_status = excluded.rsvp_status,
  proposed_slot_label = excluded.proposed_slot_label,
  invite_id = excluded.invite_id, location_name = excluded.location_name,
  join_url = excluded.join_url, attendees_json = excluded.attendees_json`;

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
  readonly start_at: number;
}

/** Gives every event its row. A copy of the same event in a second calendar gets one of its own. */
function assignRowIds(
  rows: ReadonlyArray<StoredEventRow>,
  events: ReadonlyArray<EventKitExportedEvent>,
) {
  const owners = new Map(rows.map((row) => [row.id, row.account_id]));
  return events.map((ev) => {
    const sharedId = toEventRowId(ev);
    const ownId = `${sharedId}@${ev.accountId}`;
    const isShared = (owners.get(sharedId) ?? ev.accountId) !== ev.accountId;
    const id = isShared || owners.has(ownId) ? ownId : sharedId;
    owners.set(id, ev.accountId);
    return { ev, id, print: fingerprint(ev) };
  });
}

function deleteEventRow(store: StoreDb, eventRowId: string): void {
  store.db.prepare(`DELETE FROM calendar_events WHERE id = ?`).run(eventRowId);
  store.db.prepare(`DELETE FROM inbox_items WHERE id = ?`).run(`invite-${eventRowId}`);
}

function resolveEventKitFields(
  ev: EventKitExportedEvent,
  override: LocalCalendarOverrideRow | undefined,
) {
  const startMs = override?.start_at ?? ev.startMs;
  const endMs = override?.end_at ?? ev.endMs;
  return {
    tone:
      (override?.calendar_id as "personal" | "work" | "teams" | null) ?? classifyCalendarTone(ev),
    startMs,
    endMs,
    title: override?.title ?? ev.title,
    notes: override?.description ?? ev.notes,
    rsvpStatus: override?.rsvp_status ?? ev.rsvpStatus,
    proposedSlotLabel: override?.proposed_slot_label ?? null,
    location: override?.location_name ?? ev.location ?? null,
    start: new Date(startMs),
    durMin: Math.max(15, Math.round((endMs - startMs) / 60_000)),
  };
}

function upsertSingleEventKitEvent(
  store: StoreDb,
  insEv: ReturnType<StoreDb["db"]["prepare"]>,
  ev: EventKitExportedEvent,
  ctx: {
    readonly eventRowId: string;
    readonly override: LocalCalendarOverrideRow | undefined;
    readonly syncedAccounts: Set<string>;
  },
): void {
  const { eventRowId } = ctx;
  if (ctx.override?.deleted === 1) {
    deleteEventRow(store, eventRowId);
    return;
  }
  const fields = resolveEventKitFields(ev, ctx.override);
  if (!ctx.syncedAccounts.has(ev.accountId)) {
    ensureEventKitAccount(store, ev, fields.tone);
    ctx.syncedAccounts.add(ev.accountId);
  }
  const inviteId =
    fields.rsvpStatus === "pending" || ev.rsvpStatus === "pending" ? `invite-${eventRowId}` : null;
  insEv.run(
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
    fields.durMin,
    ev.isAllDay ? 1 : 0,
    fields.endMs - fields.startMs > 86_400_000 ? 1 : 0,
    ev.organizerName,
    ev.organizerEmail,
    fields.rsvpStatus,
    fields.proposedSlotLabel,
    inviteId,
    fields.location,
    ev.url ?? null,
    JSON.stringify(ev.attendees),
  );
  if (inviteId !== null && fields.rsvpStatus === "pending") {
    syncEventKitInviteProjection(store, ev, {
      eventRowId,
      inviteId,
      title: fields.title,
      startMs: fields.startMs,
      notes: fields.notes,
    });
  } else {
    store.db.prepare(`DELETE FROM inbox_items WHERE id = ?`).run(`invite-${eventRowId}`);
  }
}

function readOverrides(store: StoreDb): Map<string, LocalCalendarOverrideRow> {
  const rows = sqlAll<LocalCalendarOverrideRow>(
    store.db,
    `SELECT event_id, rsvp_status, proposed_slot_label, deleted, title, description,
            start_at, end_at, calendar_id, location_name
     FROM local_calendar_overrides`,
  );
  return new Map(rows.map((row) => [row.event_id, row]));
}

function listStoredRows(store: StoreDb): Array<StoredEventRow> {
  return sqlAll<StoredEventRow>(
    store.db,
    `SELECT id, account_id, provider_event_id, occurrence_key, start_at
     FROM calendar_events WHERE id LIKE 'ek-%'`,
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
    const wasRead = row.start_at >= window.fromMs && row.start_at < window.toMs;
    return singleEvents.has(eventKey) || wasRead;
  });
  return new Set(removed.map((row) => row.id));
}

function replaceCalendars(store: StoreDb, read: EventKitReadResult): void {
  for (const calendar of read.calendars) {
    upsertEventKitCalendarAccount(store, calendar);
  }
  const present = new Set(read.calendars.map((calendar) => calendar.accountId));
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
  const changed = assignRowIds(keptRows, read.events).filter(
    (entry) => removedIds.has(entry.id) || applied.get(entry.id) !== entry.print,
  );
  if (!calendarsChanged && changed.length === 0 && removedIds.size === 0) return NOTHING_APPLIED;

  const overrides = readOverrides(store);
  const syncedAccounts = new Set(read.calendars.map((calendar) => calendar.accountId));
  store.transaction(() => {
    if (calendarsChanged) replaceCalendars(store, read);
    const insert = store.db.prepare(EVENTKIT_UPSERT_SQL);
    for (const id of removedIds) deleteEventRow(store, id);
    for (const { ev, id } of changed) {
      upsertSingleEventKitEvent(store, insert, ev, {
        eventRowId: id,
        override: overrides.get(id),
        syncedAccounts,
      });
    }
  });
  applied.set(CALENDARS_KEY, calendarsPrint);
  for (const id of removedIds) applied.delete(id);
  for (const { id, print } of changed) applied.set(id, print);
  store.bumpRevision();
  return { changed: true, mayReachFurther: removedIds.size > 0 };
}
