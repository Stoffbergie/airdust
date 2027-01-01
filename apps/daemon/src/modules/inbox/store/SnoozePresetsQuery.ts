// @effect-diagnostics globalDate:off
import type { DatabaseSync } from "node:sqlite";

import type { CalendarEventView, SnoozePresetView } from "@airdust/contracts";
import {
  findOpenSlotHour,
  isAllDayLike,
  isAttended,
} from "@airdust/shared/calendar/calendarLayout";
import { formatClock, formatDayLabel, timeOnDay } from "@airdust/shared/inbox/inboxTime";

import { queryVisibleCalendarEvents } from "../../calendar/store/CalendarViewQuery.ts";

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const LOOKAHEAD_DAYS = 4;
const WORKDAY_START_HOUR = 10;
const WORKDAY_END_HOUR = 17;
const MIN_SNOOZE_MS = 30 * MINUTE_MS;
const LEAD_BEFORE_EVENT_MS = 15 * MINUTE_MS;

interface SnoozeClock {
  readonly nowMs: number;
  readonly useUtc: boolean;
}

/** Counts hours as a wall clock shows them, so a clock change in between moves them along. */
function clockHoursBetween(fromMs: number, toMs: number, useUtc: boolean): number {
  const clockChangeMinutes = useUtc
    ? 0
    : new Date(fromMs).getTimezoneOffset() - new Date(toMs).getTimezoneOffset();
  return (toMs - fromMs + clockChangeMinutes * MINUTE_MS) / HOUR_MS;
}

function findNextFreeAt(
  todayEvents: ReadonlyArray<CalendarEventView>,
  { nowMs, useUtc }: SnoozeClock,
): number | undefined {
  const dayStart = timeOnDay(nowMs, {}, useUtc);
  const earliestHour =
    Math.ceil(clockHoursBetween(dayStart, nowMs + MIN_SNOOZE_MS, useUtc) * 4) / 4;
  const hour = findOpenSlotHour({
    busy: todayEvents,
    durationMinutes: 30,
    windowStartHour: Math.max(WORKDAY_START_HOUR, earliestHour),
    windowEndHour: WORKDAY_END_HOUR,
  });
  if (hour === undefined) return undefined;
  const wholeHour = Math.floor(hour);
  return timeOnDay(nowMs, { hour: wholeHour }, useUtc) + (hour - wholeHour) * HOUR_MS;
}

type SnoozeCandidate = Omit<SnoozePresetView, "detail">;

function buildTodayCandidates(
  today: ReadonlyArray<CalendarEventView>,
  nextFreeAt: number | undefined,
  { nowMs, useUtc }: SnoozeClock,
): Array<SnoozeCandidate> {
  const personal = today.find((event) => event.calendarId === "personal" && event.endAt > nowMs);
  const afternoon = today.find(
    (event) =>
      event.calendarId !== "personal" &&
      event.startAt >= timeOnDay(nowMs, { hour: 13 }, useUtc) &&
      event.startAt - LEAD_BEFORE_EVENT_MS > nowMs,
  );
  const candidates: Array<SnoozeCandidate> = [];
  if (personal !== undefined) {
    candidates.push({
      id: "after-personal",
      label: `After ${personal.title}`,
      wakeAt: personal.endAt,
      eventRef: personal.id,
    });
  } else if (nextFreeAt !== undefined) {
    candidates.push({ id: "later-today", label: "Later today", wakeAt: nextFreeAt });
  }
  if (afternoon !== undefined) {
    candidates.push({
      id: "before-afternoon",
      label: `Before ${afternoon.title}`,
      wakeAt: afternoon.startAt - LEAD_BEFORE_EVENT_MS,
      eventRef: afternoon.id,
    });
  } else {
    const endOfDay = timeOnDay(nowMs, { hour: WORKDAY_END_HOUR }, useUtc);
    candidates.push({ id: "end-of-day", label: "End of day", wakeAt: endOfDay });
  }
  return candidates;
}

function buildCandidates(
  events: ReadonlyArray<CalendarEventView>,
  nextFreeAt: number | undefined,
  clock: SnoozeClock,
): Array<SnoozeCandidate> {
  const { nowMs, useUtc } = clock;
  const tomorrowStart = timeOnDay(nowMs, { dayOffset: 1 }, useUtc);
  const timed = events.filter((event) => !isAllDayLike(event));
  const today = timed.filter((event) => event.startAt < tomorrowStart);
  const later = timed.find(
    (event) =>
      event.calendarId === "work" &&
      event.startAt >= tomorrowStart &&
      event.startAt - LEAD_BEFORE_EVENT_MS > nowMs,
  );
  const candidates = buildTodayCandidates(today, nextFreeAt, clock);
  candidates.push({
    id: "tomorrow-morning",
    label: "Tomorrow morning",
    wakeAt: timeOnDay(nowMs, { dayOffset: 1, hour: 9 }, useUtc),
  });
  if (later !== undefined) {
    candidates.push({
      id: "before-upcoming",
      label: `Before ${later.title}`,
      wakeAt: later.startAt - LEAD_BEFORE_EVENT_MS,
      eventRef: later.id,
    });
  }
  return candidates
    .filter((candidate) => candidate.wakeAt > nowMs)
    .sort((a, b) => a.wakeAt - b.wakeAt);
}

function describeWakeAt(
  { label, wakeAt }: SnoozeCandidate,
  { nowMs, useUtc }: SnoozeClock,
): string {
  const clock = formatClock(wakeAt, useUtc);
  const day = formatDayLabel(wakeAt, nowMs, useUtc);
  return day === "Today" || label.startsWith(day) ? clock : `${day} ${clock}`;
}

/** Finds the times an item can be snoozed to that fit the coming days, the first one first. */
export function querySnoozePresets(
  db: DatabaseSync,
  clock: SnoozeClock,
): ReadonlyArray<SnoozePresetView> {
  const { nowMs, useUtc } = clock;
  const events = queryVisibleCalendarEvents(db, {
    rangeStartMs: timeOnDay(nowMs, {}, useUtc),
    rangeEndMs: timeOnDay(nowMs, { dayOffset: LOOKAHEAD_DAYS }, useUtc),
    nowMs,
    mode: useUtc ? "local-fixtures" : "live",
  }).filter(isAttended);
  const todayDay = useUtc ? new Date(nowMs).getUTCDate() : new Date(nowMs).getDate();
  const todayEvents = events.filter((event) => event.dayOfMonth === todayDay && !event.isAllDay);
  return buildCandidates(events, findNextFreeAt(todayEvents, clock), clock).map((candidate) => ({
    ...candidate,
    detail: describeWakeAt(candidate, clock),
  }));
}
