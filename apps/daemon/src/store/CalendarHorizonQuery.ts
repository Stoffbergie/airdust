// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import type { CalendarEventView, RsvpHorizonView } from "@airdust/contracts";
import {
  findOpenSlotHour,
  findOverlappingEvents,
  isAttended,
  isSameOccurrence,
} from "@airdust/shared/calendarLayout";
import { findVideoCallUrl } from "@airdust/shared/calendarLinks";

import { sliceEventByDay, startOfDay, toWallClock } from "./calendarDaySlices.ts";
import { queryCalendarEvent } from "./CalendarQueries.ts";
import { queryVisibleCalendarEvents } from "./CalendarViewQuery.ts";
import { toPlainDescription } from "./eventDescription.ts";
import { formatHour, sqlGet } from "./queryRows.ts";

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
        !ev.isCancelled &&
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
  const durationMinutes = Math.round((target.endAt - target.startAt) / 60_000);
  const openHour = findOpenSlotHour({
    busy: dayEvents
      .filter((ev) => ev.id !== target.id && isAttended(ev) && !ev.isAllDay)
      .map((ev) => ({ startHour: ev.startHour, durationMinutes: ev.durationMinutes })),
    durationMinutes,
    windowStartHour: Math.max(earliestFutureHour, window.windowStartHour),
    windowEndHour: window.windowEndHour,
    excludeHour: target.startHour,
  });
  if (openHour === undefined) {
    return undefined;
  }
  const endLabel = formatHour(openHour + durationMinutes / 60);
  return {
    startHour: openHour,
    durationMinutes,
    label: `${formatHour(openHour)} – ${endLabel}`,
    availabilitySource:
      target.rsvpCapability === "teams_native" ? "teams_schedule" : "local_calendars",
  };
}

/** Where now falls on the day of the event. Below 0 or above 24 when that is another day. */
function hoursIntoDay(eventStartMs: number, nowMs: number, useUtc: boolean): number {
  const now = toWallClock(nowMs, useUtc);
  if (now.dateKey === toWallClock(eventStartMs, useUtc).dateKey) return now.hour;
  return nowMs < eventStartMs ? -1 : 25;
}

function buildHorizonContext(
  target: CalendarEventView,
  dayEvents: ReadonlyArray<CalendarEventView>,
  nowMs: number,
  useUtc: boolean,
): RsvpHorizonView {
  const conflict = findOverlappingEvents(target, dayEvents)[0];
  const windowStartHour = Math.min(20, Math.max(0, Math.floor(target.startHour) - 1));
  const windowEndHour = Math.min(
    24,
    Math.max(windowStartHour + 4, Math.ceil(target.startHour + target.durationMinutes / 60)),
  );
  const nowHour = hoursIntoDay(target.startAt, nowMs, useUtc);
  const suggestedSlot =
    conflict === undefined
      ? undefined
      : resolveSuggestedSlot(target, dayEvents, { windowStartHour, windowEndHour, nowHour });
  const overlap = computeOverlapMeta(target, conflict);
  const { monthLabel } = toWallClock(target.startAt, useUtc);

  return {
    inviteId: target.inviteId ?? target.id,
    eventId: target.id,
    dayLabel: target.dayLabel,
    dayNum: String(target.dayOfMonth),
    title: target.title,
    subtitle: `${target.dayLabel}, ${String(target.dayOfMonth)} ${monthLabel} · ${target.timeRange} · ${target.calendarLabel}${target.isRecurring ? " · Repeats" : ""} · Organized by ${target.organizerName ?? "Organizer"}`,
    description: toPlainDescription(target.description),
    rsvpStatus: target.rsvpStatus,
    proposedSlotLabel: target.proposedSlotLabel,
    rsvpCapability: target.rsvpCapability,
    organizerName: target.organizerName ?? "Organizer",
    organizerEmail: target.organizerEmail ?? "",
    linkedThreadId: target.linkedThreadId,
    windowStartHour,
    windowEndHour,
    nowHour,
    nowLabel: formatHour(toWallClock(nowMs, useUtc).hour),
    hasOverlap: overlap.hasOverlap,
    overlapBannerTitle: overlap.bannerTitle,
    overlapBannerDetail:
      suggestedSlot !== undefined ? `You are open at ${suggestedSlot.label}` : undefined,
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
  useUtc = true,
): RsvpHorizonView | undefined {
  const row = sqlGet<{ readonly id: string }>(
    db,
    `SELECT id FROM calendar_events WHERE invite_id = ?
     ORDER BY id IS (SELECT target_id FROM inbox_items WHERE inbox_items.id = ?) DESC,
              end_at <= ?, start_at LIMIT 1`,
    inviteId,
    inviteId,
    nowMs,
  );
  const event = row && queryCalendarEvent(db, { id: row.id, nowMs, useUtc });
  if (event === undefined) {
    return undefined;
  }
  const startMs = startOfDay(event.startAt, useUtc);
  const endMs = startOfDay(event.startAt, useUtc, 1);
  const [target = event] = sliceEventByDay(event, { startMs, endMs, useUtc });
  const sameDay = queryVisibleCalendarEvents(db, {
    mode: useUtc ? "local-fixtures" : "live",
    nowMs,
    rangeStartMs: startMs,
    rangeEndMs: endMs,
  });
  const copy = sameDay.find((ev) => isSameOccurrence(ev, event) && !ev.isCancelled);
  const others = sameDay.filter((ev) => !isSameOccurrence(ev, event));
  return {
    ...buildHorizonContext(target, [...others, target], nowMs, useUtc),
    inviteId,
    joinUrl:
      findVideoCallUrl({ ...target, joinUrl: target.joinUrl ?? copy?.joinUrl }) ??
      (copy && findVideoCallUrl(copy)),
  };
}
