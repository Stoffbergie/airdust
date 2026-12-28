// @effect-diagnostics globalDate:off
import { buildSenderVisual } from "@airdust/shared/senderVisual";

import { adoptCalendarIds } from "../../store/arrivedMeetings.ts";
import { followNewUid } from "../../store/CalendarAttachedItems.ts";
import { rememberArrivedMeetings } from "../../store/MeetingOverlay.ts";
import { DAY_MS, sqlAll, sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import { listParts, readInParts } from "../readInParts.ts";
import { storeAccountsWithNames } from "../returningAccountNames.ts";
import type { EventKitExportedEvent, EventKitReadResult } from "./eventKitBridge.ts";
import { classifyCalendarTone, upsertEventKitCalendarAccount } from "./eventKitProjection.ts";
import {
  type AppliedEvent,
  assignRowIds,
  type CalendarWindow,
  findRemovedRowIds,
  fingerprint,
  keepOneCopyEach,
  listRowOwners,
  listStoredRows,
  toEventRowId,
} from "./eventKitRows.ts";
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

/** What one read of Apple Calendar did to the store. */
export interface AppliedRead {
  readonly changed: boolean;
  /** Other dates may have changed too: the rest of a series, or where a removed event moved to. */
  readonly mayReachFurther: boolean;
}

const NOTHING_APPLIED: AppliedRead = { changed: false, mayReachFurther: false };

const UPDATED_COLUMNS = `
  account_id, calendar_id, calendar_label, title, description, start_at, end_at, day_of_month,
  start_hour, duration_minutes, is_all_day, is_long, organizer_name, organizer_email,
  ical_uid, rsvp_status, proposed_slot_label, invite_id, location_name, join_url,
  attendees_json, is_recurring, is_cancelled, can_edit, reminder_minutes, repeats, changed_at`
  .trim()
  .split(/,\s+/);

/** Leaves an event alone that is stored like this already, as after every start most are. */
const EVENTKIT_UPSERT_SQL = `INSERT INTO calendar_events(
  id, account_id, source, calendar_id, calendar_label, provider_event_id, occurrence_key, ical_uid,
  title, description, start_at, end_at, day_of_month, start_hour, duration_minutes, is_all_day, is_long,
  organizer_name, organizer_email, rsvp_status, proposed_slot_label, rsvp_capability, invite_id,
  location_name, join_url, attendees_json, is_recurring, is_cancelled, can_edit, reminder_minutes,
  repeats, changed_at
) VALUES (?, ?, 'calendar', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'calendar_handoff', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
ON CONFLICT(id) DO UPDATE SET
  ${UPDATED_COLUMNS.map((name) => `${name} = excluded.${name}`).join(", ")}
WHERE (${UPDATED_COLUMNS.join(", ")})
  IS NOT (${UPDATED_COLUMNS.map((name) => `excluded.${name}`).join(", ")})`;

const CALENDARS_KEY = "calendars";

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
 * Splits what changed into parts to store one after the other. When events are removed, all events
 * new to the store go first, as one that moved comes back under a new id and must not go missing.
 */
function splitChanges<Entry extends { readonly id: string }>(
  changed: ReadonlyArray<Entry>,
  removedIds: ReadonlySet<string>,
  keptIds: ReadonlySet<string>,
) {
  const mayReplaceRemoved = ({ id }: Entry) => removedIds.size > 0 && !keptIds.has(id);
  const replacements = changed.filter(mayReplaceRemoved);
  const [firstPart = [], ...otherParts] = listParts(
    changed.filter((entry) => !mayReplaceRemoved(entry)),
  );
  return { firstPart: [...replacements, ...firstPart], otherParts };
}

interface ApplyOptions {
  readonly window: CalendarWindow;
  readonly applied: Map<string, AppliedEvent>;
}

/** Brings the store in line with one read of Apple Calendar in one go. */
export function applyEventKitRead(
  store: StoreDb,
  read: EventKitReadResult,
  options: ApplyOptions,
): AppliedRead {
  const steps = applyEventKitReadInSteps(store, read, options);
  let step = steps.next();
  while (step.done !== true) step = steps.next();
  return step.value;
}

/**
 * Brings the store in line with one read of Apple Calendar. Only what differs from the last read is
 * written, and only events that start inside the window can be removed. A normal change is stored
 * at once, and a large one in steps that each leave the store consistent.
 */
export function* applyEventKitReadInSteps(
  store: StoreDb,
  read: EventKitReadResult,
  options: ApplyOptions,
): Generator<void, AppliedRead> {
  const { window, applied } = options;
  if (read.calendars.length === 0) return NOTHING_APPLIED;
  const calendarsPrint = fingerprint(read.calendars);
  const calendarsChanged = applied.get(CALENDARS_KEY)?.print !== calendarsPrint;
  const storedRows = yield* listStoredRows(store);
  const removedIds = yield* findRemovedRowIds(storedRows, read, window);
  const keptRows = storedRows.filter((row) => !removedIds.has(row.id));
  const owners = listRowOwners(store, keptRows);
  const entries = yield* readInParts(read.events, (part) => assignRowIds(owners, part));
  const chosen = yield* keepOneCopyEach(entries, applied);
  const changed = chosen.filter(
    (entry) => removedIds.has(entry.id) || applied.get(entry.id)?.print !== entry.print,
  );
  for (const { id, print, seen } of chosen) {
    if (applied.get(id)?.print === print) applied.set(id, { print, seen });
  }
  if (!calendarsChanged && changed.length === 0 && removedIds.size === 0) return NOTHING_APPLIED;

  const insert = store.db.prepare(EVENTKIT_UPSERT_SQL);
  const keptIds = new Set(keptRows.map(({ id }) => id));
  const { firstPart, otherParts } = splitChanges(changed, removedIds, keptIds);
  const storeEvents = (part: ReadonlyArray<(typeof changed)[number]>) => {
    for (const { ev, id } of part) upsertEvent(store, insert, ev, id);
    adoptCalendarIds(store.db);
  };
  store.transaction(() => {
    rememberArrivedMeetings(store.db);
    if (calendarsChanged) replaceCalendars(store, read);
    for (const id of removedIds) deleteEventRow(store, id);
    shareKeptEdits(store, changed);
    storeEvents(firstPart);
  });
  applied.set(CALENDARS_KEY, { print: calendarsPrint, seen: new Set() });
  for (const id of removedIds) applied.delete(id);
  for (const { id, print, seen } of firstPart) applied.set(id, { print, seen });
  store.bumpRevision();
  for (const part of otherParts) {
    yield;
    store.transaction(() => storeEvents(part));
    for (const { id, print, seen } of part) applied.set(id, { print, seen });
    store.bumpRevision();
  }
  const seriesChanged = changed.some(({ ev }) => ev.isRecurring === true);
  return { changed: true, mayReachFurther: seriesChanged || removedIds.size > 0 };
}
