import { toWallClock } from "../../store/calendarDaySlices.ts";
import { findStoredEvent } from "../../store/CalendarQueries.ts";
import { toPlainDescription } from "../../store/eventDescription.ts";
import { loadMeetingOverlay } from "../../store/MeetingOverlay.ts";
import { formatHour, sqlAll, sqlGet } from "../../store/queryRows.ts";
import type { StoreDb } from "../../store/StoreDb.ts";
import type { EventKitExportedEvent } from "./eventKitBridge.ts";

const CHANGED_OCCURRENCE_MARK = "/RID=";
const SNIPPET_LENGTH = 140;

interface PendingInviteRow {
  readonly id: string;
  readonly account_id: string;
  readonly account_name: string;
  readonly provider_event_id: string;
  readonly ical_uid: string;
  readonly invite_id: string;
  readonly title: string;
  readonly description: string;
  readonly start_at: number;
  readonly is_all_day: number;
  readonly organizer_name: string;
}

/** The calendar gives a changed occurrence its own mark at the end of the shared event id. */
export function dropOccurrenceMark(id: string): string {
  return id.split(CHANGED_OCCURRENCE_MARK)[0] ?? id;
}

/**
 * Names the inbox row of an invite. All its occurrences, and its copies in other calendars, share
 * one.
 */
export function toInviteId(ev: EventKitExportedEvent): string {
  const uid = ev.icalUid || ev.providerEventId;
  return ev.isRecurring === true
    ? `invite-ek-${dropOccurrenceMark(uid)}`
    : `invite-ek-${uid}-${ev.occurrenceKey}`;
}

/** Older versions had a row for every occurrence. What was done with it holds for the whole invite. */
function adoptOldTriage(store: StoreDb, invite: PendingInviteRow): void {
  store.db
    .prepare(
      `INSERT OR IGNORE INTO local_triage_intent(
         inbox_id, state, unread_override, flagged_override, snoozed_until, snooze_label, updated_at
       ) SELECT ?, state, unread_override, flagged_override, snoozed_until, snooze_label, updated_at
         FROM local_triage_intent
         WHERE inbox_id = ? AND NOT EXISTS (SELECT 1 FROM inbox_items WHERE id = ?)`,
    )
    .run(
      invite.invite_id,
      `invite-${invite.id.replace(/(-orig:\d+)@.*$/, "$1")}`,
      invite.invite_id,
    );
}

/** Leaves out invites that were answered through Teams and that Apple Calendar still shows open. */
function createPendingCheck(db: StoreDb["db"]): (eventId: string) => boolean {
  const overlay = loadMeetingOverlay(db);
  if (!overlay.hasAnswers) return () => true;
  return (eventId) => {
    const row = findStoredEvent(db, eventId);
    return row !== undefined && overlay.apply(row)?.rsvp_status === "pending";
  };
}

/** The next occurrence of every invite that waits for an answer and is not over yet. */
function findOpenInvites(store: StoreDb, nowMs: number): Array<PendingInviteRow> {
  const isStillPending = createPendingCheck(store.db);
  const rows = sqlAll<PendingInviteRow>(
    store.db,
    `SELECT e.id, e.account_id, a.display_name AS account_name, e.provider_event_id, e.ical_uid,
            e.invite_id, e.title, e.description, e.start_at, e.is_all_day, e.organizer_name
     FROM calendar_events e JOIN accounts a ON a.id = e.account_id
     WHERE e.id LIKE 'ek-%' AND e.invite_id IS NOT NULL AND e.end_at > ?
     ORDER BY a.enabled DESC, e.start_at, e.id`,
    nowMs,
  ).filter((row) => isStillPending(row.id));
  const byInvite = new Map<string, PendingInviteRow>();
  for (const row of rows) {
    const key = dropOccurrenceMark(row.ical_uid || row.provider_event_id);
    if (!byInvite.has(key)) byInvite.set(key, row);
  }
  return [...byInvite.values()];
}

function saveInviteRow(store: StoreDb, invite: PendingInviteRow): boolean {
  adoptOldTriage(store, invite);
  const start = toWallClock(invite.start_at, false);
  const triage = sqlGet<{
    readonly state: string;
    readonly unread_override: number | null;
    readonly flagged_override: number | null;
  }>(
    store.db,
    `SELECT state, unread_override, flagged_override FROM local_triage_intent
     WHERE inbox_id = ?`,
    invite.invite_id,
  );
  const time = invite.is_all_day === 1 ? "All day" : formatHour(start.hour);
  const result = store.db
    .prepare(
      `INSERT INTO inbox_items(
         id, account_id, account_label, source, kind, target_id, thread_id, calendar_day, calendar_day_num,
         sender, title, snippet, time_label, group_label, arrived_at, event_start_at, state, unread, flagged
       ) VALUES (?, ?, ?, 'calendar', 'calendar', ?, ?, ?, ?, ?, ?, ?, ?, 'Upcoming', ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         account_id = excluded.account_id, account_label = excluded.account_label,
         target_id = excluded.target_id, thread_id = excluded.thread_id,
         calendar_day = excluded.calendar_day, calendar_day_num = excluded.calendar_day_num,
         sender = excluded.sender, title = excluded.title, snippet = excluded.snippet,
         time_label = excluded.time_label, arrived_at = excluded.arrived_at,
         event_start_at = excluded.event_start_at, rev = rev + 1
       WHERE (account_id, account_label, target_id, sender, title, snippet, time_label, event_start_at)
         IS NOT (excluded.account_id, excluded.account_label, excluded.target_id, excluded.sender,
                 excluded.title, excluded.snippet, excluded.time_label, excluded.event_start_at)`,
    )
    .run(
      invite.invite_id,
      invite.account_id,
      invite.account_name,
      invite.id,
      invite.id,
      start.dayLabel,
      start.day,
      invite.title,
      `${time} · ${invite.organizer_name || invite.account_name}`,
      toPlainDescription(invite.description).slice(0, SNIPPET_LENGTH),
      `${start.dayLabel} ${String(start.day)} ${start.monthLabel}`,
      invite.start_at,
      invite.start_at,
      triage?.state ?? "open",
      triage?.unread_override ?? 1,
      triage?.flagged_override ?? 0,
    );
  return Number(result.changes) > 0;
}

/**
 * Keeps one inbox row for each invite that still needs an answer. Time passing alone can change the
 * outcome, so this runs after every read of the calendar. Returns whether anything changed.
 */
export function refreshInviteInbox(store: StoreDb, nowMs: number): boolean {
  const invites = findOpenInvites(store, nowMs);
  const openIds = new Set(invites.map((invite) => invite.invite_id));
  const staleIds = sqlAll<{ readonly id: string }>(
    store.db,
    `SELECT id FROM inbox_items WHERE id LIKE 'invite-ek-%'`,
  ).filter((row) => !openIds.has(row.id));
  const changed = store.transaction(() => {
    const remove = store.db.prepare(`DELETE FROM inbox_items WHERE id = ?`);
    for (const { id } of staleIds) remove.run(id);
    const saved = invites.map((invite) => saveInviteRow(store, invite));
    return staleIds.length > 0 || saved.includes(true);
  });
  if (changed) store.bumpRevision();
  return changed;
}
