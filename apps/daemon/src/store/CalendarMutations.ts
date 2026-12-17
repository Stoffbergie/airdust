// @effect-diagnostics nodeBuiltinImport:off globalDate:off cryptoRandomUUID:off
import * as NodeCrypto from "node:crypto";

import type { CalendarEventMutationInput, RsvpStatus } from "@airdust/contracts";

import { queryRsvpHorizon } from "./CalendarHorizonQuery.ts";
import { DAY_MS, sqlGet } from "./queryRows.ts";
import type { StoreDb } from "./StoreDb.ts";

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
  if (row === undefined) {
    return;
  }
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
        options.status === "proposed" && resolvedProposedLabel !== undefined
          ? `Propose ${resolvedProposedLabel} for ${row.title}`
          : `RSVP ${options.status} for ${row.title}`,
      payload: { ...options, proposedSlotLabel: resolvedProposedLabel },
      forceNoSend: true,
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

function resolveTargetYearMonth(
  store: StoreDb,
  input: CalendarEventMutationInput,
  referenceNowMs: number,
  useUtc: boolean,
): { readonly year: number; readonly monthIndex: number; readonly day: number } {
  const parsedKey =
    input.dateKey !== undefined ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(input.dateKey) : null;
  if (parsedKey !== null) {
    return {
      year: Number(parsedKey[1]),
      monthIndex: Number(parsedKey[2]) - 1,
      day: input.dayOfMonth,
    };
  }
  if (input.id !== undefined) {
    const existing = sqlGet<{ readonly start_at: number }>(
      store.db,
      `SELECT start_at FROM calendar_events WHERE id = ? LIMIT 1`,
      input.id,
    );
    if (existing !== undefined) {
      const d = new Date(existing.start_at);
      return {
        year: useUtc ? d.getUTCFullYear() : d.getFullYear(),
        monthIndex: useUtc ? d.getUTCMonth() : d.getMonth(),
        day: input.dayOfMonth,
      };
    }
  }
  const ref = new Date(referenceNowMs);
  return {
    year: useUtc ? ref.getUTCFullYear() : ref.getFullYear(),
    monthIndex: useUtc ? ref.getUTCMonth() : ref.getMonth(),
    day: input.dayOfMonth,
  };
}

function recordEditOverride(
  store: StoreDb,
  eventId: string,
  input: CalendarEventMutationInput,
  times: { readonly startAt: number; readonly endAt: number },
): void {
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
      input.title.trim(),
      input.description ?? "",
      times.startAt,
      times.endAt,
      input.calendarId,
      input.locationName ?? null,
      Date.now(),
    );
}

function resolveEventAccountTarget(
  store: StoreDb,
  input: CalendarEventMutationInput,
): { readonly accountId: string; readonly label: string } {
  if (input.id !== undefined) {
    const existing = sqlGet<{
      readonly account_id: string;
      readonly calendar_id: string;
      readonly calendar_label: string;
    }>(
      store.db,
      `SELECT account_id, calendar_id, calendar_label FROM calendar_events WHERE id = ? LIMIT 1`,
      input.id,
    );
    if (existing !== undefined && existing.calendar_id === input.calendarId) {
      return { accountId: existing.account_id, label: existing.calendar_label };
    }
  }
  return resolveCalendarTarget(store, input.calendarId);
}

/** Creates or updates a local calendar event (`06d`/`06f`) without mutating upstream servers. */
export function upsertLocalCalendarEvent(
  store: StoreDb,
  input: CalendarEventMutationInput,
  referenceNowMs: number,
  useUtc = true,
): string {
  validateEventInput(input);
  const id = input.id ?? `ev-local-${NodeCrypto.randomUUID().slice(0, 8)}`;
  const { year, monthIndex, day } = resolveTargetYearMonth(store, input, referenceNowMs, useUtc);
  const hour = Math.floor(input.startHour);
  const minute = Math.round((input.startHour % 1) * 60);
  const startAt = useUtc
    ? Date.UTC(year, monthIndex, day, hour, minute)
    : new Date(year, monthIndex, day, hour, minute).getTime();
  const endAt = startAt + input.durationMinutes * 60_000;
  const isLong = endAt - startAt > DAY_MS ? 1 : 0;
  const { accountId, label } = resolveEventAccountTarget(store, input);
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
    recordEditOverride(store, id, input, { startAt, endAt });
    store.db
      .prepare(`UPDATE inbox_items SET account_id = ?, account_label = ? WHERE target_id = ?`)
      .run(accountId, label, id);
  });
  store.bumpRevision();
  return id;
}

/** Deletes a local calendar event (`06e`) and records a tombstone so sync will not resurrect it. */
export function deleteLocalCalendarEvent(store: StoreDb, eventId: string): void {
  store.transaction(() => {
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
