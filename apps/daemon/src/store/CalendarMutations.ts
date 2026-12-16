// @effect-diagnostics nodeBuiltinImport:off globalDate:off cryptoRandomUUID:off
import * as NodeCrypto from "node:crypto";

import type { CalendarEventMutationInput, RsvpStatus } from "@airdust/contracts";

import { DAY_MS, sqlGet } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

/** Atomically updates RSVP response state and stages an outbox intent (zero remote sends). */
export function setCalendarRsvp(
  store: StoreDb,
  options: {
    readonly inviteId: string;
    readonly status: RsvpStatus;
    readonly proposedSlotLabel?: string | undefined;
  },
): void {
  const row = sqlGet<{ readonly id: string; readonly account_id: string; readonly title: string }>(
    store.db,
    `SELECT id, account_id, title FROM calendar_events WHERE invite_id = ? LIMIT 1`,
    options.inviteId,
  );
  if (row === undefined) {
    return;
  }
  store.transaction(() => {
    store.db
      .prepare(
        `UPDATE calendar_events SET rsvp_status = ?, proposed_slot_label = ? WHERE invite_id = ?`,
      )
      .run(
        options.status,
        options.status === "proposed" ? (options.proposedSlotLabel ?? null) : null,
        options.inviteId,
      );
    if (options.status === "declined") {
      store.db
        .prepare(`UPDATE inbox_items SET overlap_cue = NULL, rev = rev + 1 WHERE id = ?`)
        .run(options.inviteId);
    }
    store.stageOutboxAction({
      opId: `rsvp-${options.inviteId}-${options.status}-${String(Date.now())}`,
      accountId: row.account_id,
      accountAddress: row.title,
      kind: "calendar_rsvp",
      summary:
        options.status === "proposed" && options.proposedSlotLabel !== undefined
          ? `Propose ${options.proposedSlotLabel} for ${row.title}`
          : `RSVP ${options.status} for ${row.title}`,
      payload: options,
    });
  });
}

function resolveCalendarTarget(
  store: StoreDb,
  tone: CalendarEventMutationInput["calendarId"],
): { readonly accountId: string; readonly label: string } {
  const wantPersonal = tone === "personal" ? 1 : 0;
  const source = tone === "teams" ? "teams" : "calendar";
  const matched = sqlGet<{ readonly id: string; readonly display_name: string }>(
    store.db,
    `SELECT id, display_name FROM accounts
     WHERE source = ? AND is_personal = ? AND enabled = 1
     ORDER BY seq ASC LIMIT 1`,
    source,
    wantPersonal,
  );
  if (matched !== undefined) {
    return { accountId: matched.id, label: matched.display_name };
  }
  const fallbackLabels: Record<string, string> = {
    work: "Work",
    personal: "Personal",
    teams: "Teams meetings",
  };
  return {
    accountId: `calendar:${tone}`,
    label: fallbackLabels[tone] ?? "Work",
  };
}

function validateEventInput(input: CalendarEventMutationInput): void {
  if (input.title.trim().length === 0) {
    throw new Error("Calendar event title cannot be empty");
  }
  if (!Number.isInteger(input.dayOfMonth) || input.dayOfMonth < 1 || input.dayOfMonth > 31) {
    throw new Error("dayOfMonth must be an integer between 1 and 31");
  }
  if (!Number.isFinite(input.startHour) || input.startHour < 0 || input.startHour >= 24) {
    throw new Error("startHour must be between 0 and 23.99");
  }
  if (
    !Number.isFinite(input.durationMinutes) ||
    input.durationMinutes < 5 ||
    input.durationMinutes > 1440
  ) {
    throw new Error("durationMinutes must be between 5 and 1440");
  }
}

const UPSERT_LOCAL_EVENT_SQL = `INSERT INTO calendar_events(
  id, account_id, source, calendar_id, calendar_label, provider_event_id, occurrence_key,
  ical_uid, title, description, start_at, end_at, day_of_month, start_hour,
  duration_minutes, is_all_day, is_long, organizer_name, organizer_email,
  rsvp_status, rsvp_capability, location_name, reminder_minutes
) VALUES (?, ?, 'calendar', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'You', '', 'accepted', 'calendar_handoff', ?, ?)
ON CONFLICT(id) DO UPDATE SET
  account_id = excluded.account_id, occurrence_key = excluded.occurrence_key,
  title = excluded.title, calendar_id = excluded.calendar_id, calendar_label = excluded.calendar_label,
  start_at = excluded.start_at, end_at = excluded.end_at, day_of_month = excluded.day_of_month,
  start_hour = excluded.start_hour, duration_minutes = excluded.duration_minutes,
  is_long = excluded.is_long, location_name = excluded.location_name,
  reminder_minutes = excluded.reminder_minutes, description = excluded.description`;

/** Creates or updates a local calendar event (`06d`/`06f`) without mutating upstream servers. */
export function upsertLocalCalendarEvent(
  store: StoreDb,
  input: CalendarEventMutationInput,
  referenceNowMs: number,
): string {
  validateEventInput(input);
  const id = input.id ?? `ev-local-${NodeCrypto.randomUUID().slice(0, 8)}`;
  const ref = new Date(referenceNowMs);
  const startAt = Date.UTC(
    ref.getUTCFullYear(),
    ref.getUTCMonth(),
    input.dayOfMonth,
    Math.floor(input.startHour),
    Math.round((input.startHour % 1) * 60),
  );
  const endAt = startAt + input.durationMinutes * 60_000;
  const isLong = endAt - startAt > DAY_MS ? 1 : 0;
  const { accountId, label } = resolveCalendarTarget(store, input.calendarId);
  store.transaction(() => {
    store.db
      .prepare(UPSERT_LOCAL_EVENT_SQL)
      .run(
        id,
        accountId,
        input.calendarId,
        label,
        id,
        `orig:${String(startAt)}`,
        `${id}@airdust.local`,
        input.title.trim(),
        input.description ?? "",
        startAt,
        endAt,
        input.dayOfMonth,
        input.startHour,
        input.durationMinutes,
        isLong,
        input.locationName ?? null,
        input.reminderMinutes ?? 15,
      );
    store.db
      .prepare(`UPDATE inbox_items SET account_id = ?, account_label = ? WHERE target_id = ?`)
      .run(accountId, label, id);
  });
  store.bumpRevision();
  return id;
}

/** Deletes a local calendar event (`06e`). */
export function deleteLocalCalendarEvent(store: StoreDb, eventId: string): void {
  store.db.prepare(`DELETE FROM calendar_events WHERE id = ?`).run(eventId);
  store.bumpRevision();
}
