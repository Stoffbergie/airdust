// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import type { CalendarEventView, RsvpHorizonView } from "@airdust/contracts";
import {
  findOpenSlotHour,
  findOverlappingEvents,
  isAttended,
  isSameOccurrence,
  layoutCalendarDayEvents,
} from "@airdust/shared/calendarLayout";
import { findVideoCallUrl } from "@airdust/shared/calendarLinks";

import { buildSenderVisual } from "../adapters/teams/teamsParser.ts";
import { sliceEventByDay, startOfDay, toWallClock } from "./calendarDaySlices.ts";
import { queryCalendarEvent } from "./CalendarQueries.ts";
import { queryVisibleCalendarEvents } from "./CalendarViewQuery.ts";
import { toPlainDescription } from "./eventDescription.ts";
import { findAskRoute, isOwnAddress, readMeetingAsk } from "./MeetingAskQuery.ts";
import { formatHour, sqlGet } from "./queryRows.ts";

const WINDOW_HOURS = 5;
const MAX_WINDOW_HOURS = 10;
const HOUR_MS = 3_600_000;

function describeClash(
  target: CalendarEventView,
  other: CalendarEventView | undefined,
): RsvpHorizonView["clash"] {
  if (other === undefined || target.isCancelled) return undefined;
  const sharedMs = Math.min(target.endAt, other.endAt) - Math.max(target.startAt, other.startAt);
  return {
    title: other.title,
    accountId: other.accountId,
    calendarId: other.calendarId,
    owningAccounts: other.owningAccounts,
    startHour: other.startHour,
    minutes: Math.round(sharedMs / 60_000),
  };
}

/** The meeting and everything else the reader goes to in the hours around it, a row for each clash. */
function buildHorizonLaneBlocks(
  dayEvents: ReadonlyArray<CalendarEventView>,
  target: CalendarEventView,
  window: { readonly startHour: number; readonly endHour: number },
): RsvpHorizonView["laneBlocks"] {
  const isShown = (ev: CalendarEventView) =>
    !ev.isAllDay &&
    ev.startHour + ev.durationMinutes / 60 > window.startHour &&
    ev.startHour < window.endHour;
  const toMs = (hour: number) => target.startAt + (hour - target.startHour) * HOUR_MS;
  const shownParts = dayEvents
    .filter((ev) => ev.id !== target.id && isAttended(ev) && isShown(ev))
    .map((ev) => ({
      ...ev,
      startAt: Math.max(ev.startAt, toMs(window.startHour)),
      endAt: Math.min(ev.endAt, toMs(window.endHour)),
    }));
  const blocks = [
    ...layoutCalendarDayEvents(shownParts),
    ...[target].filter(isShown).map((ev) => ({ ...ev, conflictColumn: 0, conflictColumns: 1 })),
  ];
  return blocks.map((ev) => ({
    id: ev.id,
    title: ev.title,
    accountId: ev.accountId,
    startHour: ev.startHour,
    durationMinutes: ev.durationMinutes,
    calendarId: ev.calendarId,
    owningAccounts: ev.owningAccounts,
    isTarget: ev.id === target.id,
    row: ev.conflictColumn,
    rowCount: ev.conflictColumns,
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
  };
}

/** Where now falls on the day of the event. Below 0 or above 24 when that is another day. */
function hoursIntoDay(eventStartMs: number, nowMs: number, useUtc: boolean): number {
  const now = toWallClock(nowMs, useUtc);
  if (now.dateKey === toWallClock(eventStartMs, useUtc).dateKey) return now.hour;
  return nowMs < eventStartMs ? -1 : 25;
}

/** Everyone in the meeting. Some calendars name the organiser only apart from the attendees. */
function listAttendees(
  db: DatabaseSync,
  { attendees, organizerName, organizerEmail = "" }: CalendarEventView,
): RsvpHorizonView["attendees"] {
  const name = organizerName ?? organizerEmail;
  const isListed = attendees.some((person) =>
    organizerEmail === ""
      ? person.name === name
      : person.email.toLowerCase() === organizerEmail.toLowerCase(),
  );
  if (name === "" || isListed || isOwnAddress(db, organizerEmail)) return attendees;
  const organizer = {
    name,
    email: organizerEmail,
    ...buildSenderVisual(name),
    role: "Organizer",
    responseStatus: "accepted" as const,
  };
  return [organizer, ...attendees];
}

function buildHorizonContext(
  target: CalendarEventView,
  dayEvents: ReadonlyArray<CalendarEventView>,
  nowMs: number,
  useUtc: boolean,
): Omit<RsvpHorizonView, "attendees"> {
  const conflict = findOverlappingEvents(target, dayEvents)[0];
  const windowStartHour = Math.min(
    24 - WINDOW_HOURS,
    Math.max(0, Math.floor(target.startHour) - 1),
  );
  const windowEndHour = Math.min(
    24,
    windowStartHour + MAX_WINDOW_HOURS,
    Math.max(
      windowStartHour + WINDOW_HOURS,
      Math.ceil(target.startHour + target.durationMinutes / 60),
    ),
  );
  const nowHour = hoursIntoDay(target.startAt, nowMs, useUtc);
  const suggestedSlot =
    conflict === undefined
      ? undefined
      : resolveSuggestedSlot(target, dayEvents, { windowStartHour, windowEndHour, nowHour });
  const { monthLabel } = toWallClock(target.startAt, useUtc);

  return {
    inviteId: target.inviteId ?? target.id,
    eventId: target.id,
    title: target.title,
    subtitle: `${target.dayLabel}, ${String(target.dayOfMonth)} ${monthLabel} · ${target.timeRange} · ${target.calendarLabel}${target.isRecurring ? " · Repeats" : ""} · Organized by ${target.organizerName ?? "Organizer"}`,
    startAt: target.startAt,
    endAt: target.endAt,
    isAllDay: target.isAllDay,
    timeRange: target.timeRange,
    description: toPlainDescription(target.description),
    rsvpStatus: target.rsvpStatus,
    rsvpCapability: target.rsvpCapability,
    proposedSlotLabel: target.proposedSlotLabel,
    organizerName: target.organizerName,
    organizerEmail: target.organizerEmail,
    linkedThreadId: target.linkedThreadId,
    windowStartHour,
    windowEndHour,
    clash: describeClash(target, conflict),
    suggestedSlot,
    laneBlocks: buildHorizonLaneBlocks(dayEvents, target, {
      startHour: windowStartHour,
      endHour: windowEndHour,
    }),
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
    attendees: listAttendees(db, target),
    inviteId,
    askRoute: event.isCancelled ? undefined : findAskRoute(db, event),
    ask: readMeetingAsk(db, { inviteId, startAt: event.startAt }),
    joinUrl:
      findVideoCallUrl({ ...target, joinUrl: target.joinUrl ?? copy?.joinUrl }) ??
      (copy && findVideoCallUrl(copy)),
  };
}
