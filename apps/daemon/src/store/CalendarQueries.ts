// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import type {
  CalendarAttendeeView,
  CalendarEventView,
  CalendarTone,
  RsvpStatus,
} from "@airdust/contracts";
import {
  dedupeCalendarEvents,
  findOverlappingEvents,
  layoutCalendarDayEvents,
} from "@airdust/shared/calendarLayout";

import { DAY_MS, formatHour, parseJsonSafe, sqlAll } from "./queryRows.ts";

interface CalendarRowSql {
  readonly id: string;
  readonly account_id: string;
  readonly calendar_id: string;
  readonly calendar_label: string;
  readonly provider_event_id: string;
  readonly occurrence_key: string;
  readonly ical_uid: string;
  readonly title: string;
  readonly description: string;
  readonly start_at: number;
  readonly end_at: number;
  readonly day_of_month: number;
  readonly start_hour: number;
  readonly duration_minutes: number;
  readonly is_all_day: number;
  readonly organizer_name: string;
  readonly organizer_email: string;
  readonly rsvp_status: string;
  readonly proposed_slot_label: string | null;
  readonly rsvp_capability: string;
  readonly invite_id: string | null;
  readonly location_name: string | null;
  readonly location_address: string | null;
  readonly join_url: string | null;
  readonly linked_thread_id: string | null;
  readonly reminder_minutes: number | null;
  readonly attendees_json: string;
}

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

function formatDateKey(d: Date, useUtc: boolean): string {
  const y = useUtc ? d.getUTCFullYear() : d.getFullYear();
  const m = (useUtc ? d.getUTCMonth() : d.getMonth()) + 1;
  const day = useUtc ? d.getUTCDate() : d.getDate();
  return `${String(y)}-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function startOfDayMs(ts: number, useUtc: boolean): number {
  const d = new Date(ts);
  if (useUtc) {
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  }
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function expandOvernightEventSlices(
  ev: CalendarEventView,
  rangeStartMs: number,
  rangeEndMs: number,
  useUtc: boolean,
): Array<CalendarEventView> {
  if (ev.isAllDay || ev.endAt <= ev.startAt) {
    return [ev];
  }
  const firstDayStart = Math.max(
    startOfDayMs(ev.startAt, useUtc),
    startOfDayMs(rangeStartMs, useUtc),
  );
  const lastDayStart = Math.min(
    startOfDayMs(ev.endAt - 1, useUtc),
    startOfDayMs(rangeEndMs, useUtc),
  );
  if (firstDayStart >= lastDayStart) {
    return [ev];
  }
  const slices: Array<CalendarEventView> = [];
  for (let dayStart = firstDayStart; dayStart <= lastDayStart; dayStart += DAY_MS) {
    const segStart = Math.max(ev.startAt, dayStart);
    const segEnd = Math.min(ev.endAt, dayStart + DAY_MS);
    if (segEnd <= segStart) {
      continue;
    }
    const d = new Date(segStart);
    const sliceStartHour =
      (useUtc ? d.getUTCHours() : d.getHours()) +
      (useUtc ? d.getUTCMinutes() : d.getMinutes()) / 60;
    const sliceDuration = Math.max(15, Math.round((segEnd - segStart) / 60_000));
    slices.push({
      ...ev,
      dayOfMonth: useUtc ? d.getUTCDate() : d.getDate(),
      dateKey: formatDateKey(d, useUtc),
      dayLabel: DAY_NAMES[useUtc ? d.getUTCDay() : d.getDay()] ?? ev.dayLabel,
      startHour: sliceStartHour,
      durationMinutes: sliceDuration,
      timeRange: `${formatHour(sliceStartHour)} – ${formatHour(sliceStartHour + sliceDuration / 60)}`,
    });
  }
  return slices.length > 0 ? slices : [ev];
}

function extractCalendarDateParts(ts: number, useUtc: boolean) {
  const d = new Date(ts);
  const year = useUtc ? d.getUTCFullYear() : d.getFullYear();
  const month = (useUtc ? d.getUTCMonth() : d.getMonth()) + 1;
  const day = useUtc ? d.getUTCDate() : d.getDate();
  const hour =
    (useUtc ? d.getUTCHours() : d.getHours()) + (useUtc ? d.getUTCMinutes() : d.getMinutes()) / 60;
  const dayLabel = DAY_NAMES[useUtc ? d.getUTCDay() : d.getDay()] ?? "Tue";
  const dateKey = `${String(year)}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  return { day, hour, dayLabel, dateKey };
}

function mapCalendarRow(row: CalendarRowSql, nowMs: number, useUtc: boolean): CalendarEventView {
  const parts = extractCalendarDateParts(row.start_at, useUtc);
  const endHour = parts.hour + row.duration_minutes / 60;
  const attendees = parseJsonSafe<Array<CalendarAttendeeView>>(row.attendees_json, []);
  return {
    id: row.id,
    accountId: row.account_id,
    calendarId: row.calendar_id as CalendarTone,
    calendarLabel: row.calendar_label,
    providerEventId: row.provider_event_id,
    occurrenceKey: row.occurrence_key,
    icalUid: row.ical_uid,
    owningAccounts: [row.account_id],
    title: row.title,
    timeRange: `${formatHour(parts.hour)} – ${formatHour(endHour)}`,
    detail: row.location_name ?? row.organizer_name,
    description: row.description,
    dayOfMonth: parts.day,
    dateKey: parts.dateKey,
    dayLabel: parts.dayLabel,
    startAt: row.start_at,
    endAt: row.end_at,
    startHour: parts.hour,
    durationMinutes: row.duration_minutes,
    isAllDay: row.is_all_day === 1,
    past: row.end_at < nowMs,
    pending: row.rsvp_status === "pending",
    rsvpStatus: row.rsvp_status as RsvpStatus,
    proposedSlotLabel: row.proposed_slot_label ?? undefined,
    inviteId: row.invite_id ?? undefined,
    organizerName: row.organizer_name || undefined,
    organizerEmail: row.organizer_email || undefined,
    locationName: row.location_name ?? undefined,
    locationAddress: row.location_address ?? undefined,
    joinUrl: row.join_url ?? undefined,
    linkedThreadId: row.linked_thread_id ?? undefined,
    reminderMinutes: row.reminder_minutes ?? undefined,
    rsvpCapability: row.rsvp_capability as CalendarEventView["rsvpCapability"],
    conflictColumn: 0,
    conflictColumns: 1,
    attendees,
  };
}

function attachOverlapSummaries(
  dayEvents: ReadonlyArray<CalendarEventView>,
): Array<CalendarEventView> {
  const positioned = layoutCalendarDayEvents(dayEvents);
  return positioned.map((ev) => {
    const firstConflict = findOverlappingEvents(ev, positioned)[0];
    if (firstConflict === undefined) {
      return ev;
    }
    const overlapMins = Math.round(
      (Math.min(ev.endAt, firstConflict.endAt) - Math.max(ev.startAt, firstConflict.startAt)) /
        60_000,
    );
    return {
      ...ev,
      overlapSummary: `Overlaps ${firstConflict.title} · ${String(overlapMins)} min`,
    };
  });
}

const CAL_SELECT = `SELECT id, account_id, calendar_id, calendar_label, provider_event_id, occurrence_key,
  ical_uid, title, description, start_at, end_at, day_of_month, start_hour,
  duration_minutes, is_all_day, organizer_name, organizer_email, rsvp_status,
  proposed_slot_label, rsvp_capability, invite_id, location_name, location_address, join_url,
  linked_thread_id, reminder_minutes, attendees_json FROM calendar_events`;

/** Queries calendar events using the Two-Tier partial B-Tree index, deduplicating visually. */
export function queryCalendarEvents(
  db: DatabaseSync,
  options: {
    readonly rangeStartMs: number;
    readonly rangeEndMs: number;
    readonly nowMs: number;
    readonly useUtc?: boolean | undefined;
    readonly enabledTones?: ReadonlyArray<CalendarTone>;
    readonly enabledAccountIds?: ReadonlySet<string> | undefined;
  },
): Array<CalendarEventView> {
  const useUtc = options.useUtc ?? true;
  const rows = sqlAll<CalendarRowSql>(
    db,
    `${CAL_SELECT} WHERE is_long = 0 AND start_at >= ? AND start_at < ? AND end_at > ?
     UNION ALL
     ${CAL_SELECT} WHERE is_long = 1 AND start_at < ? AND end_at > ?`,
    options.rangeStartMs - DAY_MS,
    options.rangeEndMs,
    options.rangeStartMs,
    options.rangeEndMs,
    options.rangeStartMs,
  );
  const mapped = rows
    .map((row) => mapCalendarRow(row, options.nowMs, useUtc))
    .filter((event) => {
      if (options.enabledAccountIds !== undefined) {
        return options.enabledAccountIds.has(event.accountId);
      }
      return options.enabledTones === undefined || options.enabledTones.includes(event.calendarId);
    });
  const deduped = dedupeCalendarEvents(mapped);
  const byDay = new Map<string, Array<CalendarEventView>>();
  for (const ev of deduped) {
    for (const slice of expandOvernightEventSlices(
      ev,
      options.rangeStartMs,
      options.rangeEndMs,
      useUtc,
    )) {
      const list = byDay.get(slice.dateKey) ?? [];
      list.push(slice);
      byDay.set(slice.dateKey, list);
    }
  }
  const laidOut: Array<CalendarEventView> = [];
  for (const dayEvents of byDay.values()) {
    laidOut.push(...attachOverlapSummaries(dayEvents));
  }
  return laidOut.sort((a, b) => a.startAt - b.startAt);
}
