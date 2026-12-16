// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import type { CalendarEventView, RsvpHorizonView } from "@airdust/contracts";
import { findOpenSlotHour, findOverlappingEvents } from "@airdust/shared/calendarLayout";

import { queryCalendarEvents } from "./CalendarQueries.ts";
import { DAY_MS, formatHour, sqlGet } from "./queryRows.ts";

const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

function computeOverlapMeta(target: CalendarEventView, conflict: CalendarEventView | undefined) {
  if (conflict === undefined) {
    return { hasOverlap: false, bannerTitle: undefined, overlapRange: undefined };
  }
  const mins = Math.round(
    (Math.min(target.endAt, conflict.endAt) - Math.max(target.startAt, conflict.startAt)) / 60_000,
  );
  return {
    hasOverlap: target.rsvpStatus !== "declined",
    bannerTitle: `Overlaps ${conflict.title} on ${conflict.calendarLabel} (${String(mins)} min)`,
    overlapRange: {
      startHour: Math.max(target.startHour, conflict.startHour),
      endHour: Math.min(
        target.startHour + target.durationMinutes / 60,
        conflict.startHour + conflict.durationMinutes / 60,
      ),
    },
  };
}

function buildHorizonLaneBlocks(
  dayEvents: ReadonlyArray<CalendarEventView>,
  targetId: string,
  windowStartHour: number,
  windowEndHour: number,
) {
  return dayEvents
    .filter(
      (ev) =>
        !ev.isAllDay &&
        ev.startHour + ev.durationMinutes / 60 > windowStartHour &&
        ev.startHour < windowEndHour,
    )
    .map((ev) => ({
      id: ev.id,
      title: ev.title,
      detail: ev.detail,
      startHour: ev.startHour,
      durationMinutes: ev.durationMinutes,
      calendarTone: ev.calendarId,
      lane: ev.calendarId === "personal" ? ("personal" as const) : ("work" as const),
      isTarget: ev.id === targetId,
      past: ev.past,
    }));
}

function resolveSuggestedSlot(
  target: CalendarEventView,
  dayEvents: ReadonlyArray<CalendarEventView>,
  window: {
    readonly windowStartHour: number;
    readonly windowEndHour: number;
    readonly nowHour: number;
  },
): RsvpHorizonView["suggestedSlot"] {
  const earliestFutureHour = Math.ceil(window.nowHour);
  const openHour = findOpenSlotHour({
    busy: dayEvents
      .filter((ev) => ev.id !== target.id && ev.rsvpStatus !== "declined" && !ev.isAllDay)
      .map((ev) => ({ startHour: ev.startHour, durationMinutes: ev.durationMinutes })),
    durationMinutes: target.durationMinutes,
    windowStartHour: Math.max(earliestFutureHour, window.windowStartHour),
    windowEndHour: window.windowEndHour,
    excludeHour: target.startHour,
  });
  if (openHour === undefined) {
    return undefined;
  }
  const endLabel = formatHour(openHour + target.durationMinutes / 60);
  return {
    startHour: openHour,
    durationMinutes: target.durationMinutes,
    label: `${formatHour(openHour)} – ${endLabel}`,
    availabilitySource:
      target.rsvpCapability === "teams_native" ? "teams_schedule" : "local_calendars",
  };
}

function buildHorizonContext(
  target: CalendarEventView,
  dayEvents: ReadonlyArray<CalendarEventView>,
  nowMs: number,
): RsvpHorizonView {
  const conflict = findOverlappingEvents(target, dayEvents)[0];
  const windowStartHour = Math.max(7, Math.floor(target.startHour) - 1);
  const windowEndHour = Math.min(20, windowStartHour + 4);
  const nowDate = new Date(nowMs);
  const nowHour = nowDate.getUTCHours() + nowDate.getUTCMinutes() / 60;
  const suggestedSlot = resolveSuggestedSlot(target, dayEvents, {
    windowStartHour,
    windowEndHour,
    nowHour,
  });
  const overlap = computeOverlapMeta(target, conflict);
  const targetDate = new Date(target.startAt);
  const monthLabel = MONTH_NAMES[targetDate.getUTCMonth()] ?? "Jan";

  return {
    inviteId: target.inviteId ?? target.id,
    eventId: target.id,
    dayLabel: target.dayLabel,
    dayNum: String(target.dayOfMonth),
    title: target.title,
    subtitle: `${target.dayLabel}, ${String(target.dayOfMonth)} ${monthLabel} · ${target.timeRange} · ${target.calendarLabel} · Organized by ${target.organizerName ?? "Organizer"}`,
    description: target.description,
    rsvpStatus: target.rsvpStatus,
    proposedSlotLabel: target.proposedSlotLabel,
    rsvpCapability: target.rsvpCapability,
    organizerName: target.organizerName ?? "Organizer",
    organizerEmail: target.organizerEmail ?? "",
    joinUrl: target.joinUrl,
    linkedThreadId: target.linkedThreadId,
    windowStartHour,
    windowEndHour,
    nowHour,
    nowLabel: formatHour(nowHour),
    hasOverlap: overlap.hasOverlap,
    overlapBannerTitle: overlap.bannerTitle,
    overlapBannerDetail:
      suggestedSlot !== undefined
        ? `You are open at ${suggestedSlot.label} (Personal title stays private)`
        : undefined,
    overlapRange: overlap.overlapRange,
    suggestedSlot,
    laneBlocks: buildHorizonLaneBlocks(dayEvents, target.id, windowStartHour, windowEndHour),
    attendees: target.attendees,
  };
}

/** Builds a dynamic `RsvpHorizonView` from live cross-calendar intervals for an invite. */
export function queryRsvpHorizon(
  db: DatabaseSync,
  inviteId: string,
  nowMs: number,
): RsvpHorizonView | undefined {
  const row = sqlGet<{ readonly id: string; readonly start_at: number }>(
    db,
    `SELECT id, start_at FROM calendar_events WHERE invite_id = ? LIMIT 1`,
    inviteId,
  );
  if (row === undefined) {
    return undefined;
  }
  const dayStart = row.start_at - (row.start_at % DAY_MS);
  const dayEvents = queryCalendarEvents(db, {
    rangeStartMs: dayStart,
    rangeEndMs: dayStart + DAY_MS,
    nowMs,
  });
  const target = dayEvents.find((ev) => ev.inviteId === inviteId);
  if (target === undefined) {
    return undefined;
  }
  return buildHorizonContext(target, dayEvents, nowMs);
}
