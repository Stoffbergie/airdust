import { formatClock, formatDayLabel } from "@airdust/shared/inbox/inboxTime";

import type { CalendarEventItem, ReminderSummaryView } from "../../../workspace/workspaceTypes.ts";
import { REMINDER_MINUTES } from "../../reminders/reminderDay.ts";
import type { ShownClock } from "../../reminders/reminderLabels.ts";
import { readStartHour } from "../meeting/meetingTimes.ts";
import { toDateKey } from "../times/calendarDates.ts";
import { toClock } from "./calendarEventTimes.ts";
import { type Placeable, recomputeVisibleOverlapColumns } from "./calendarGridLayout.ts";

type Reminders = ReadonlyArray<ReminderSummaryView>;

const MINUTE_MS = 60_000;
const NEAR_DAYS: ReadonlyArray<string> = ["Yesterday", "Today", "Tomorrow"];

/** A reminder at its time in the calendar, next to the events. */
export interface CalendarTask extends Placeable {
  readonly reminder: ReminderSummaryView;
  readonly dateKey: string;
  readonly startAt: number;
  readonly endAt: number;
}

function hasTime(
  reminder: ReminderSummaryView,
): reminder is ReminderSummaryView & { readonly dueAt: number } {
  return reminder.dueAt !== undefined && !reminder.isAllDay;
}

/** Whether the calendar shows it. One that was missed waits under To do instead. */
function isInCalendar(reminder: ReminderSummaryView, nowMs: number): boolean {
  if (!hasTime(reminder)) return false;
  return reminder.completed || reminder.dueAt + REMINDER_MINUTES * MINUTE_MS > nowMs;
}

/** The reminders that have a time, where they stand in the calendar. */
export function placeTasks(
  reminders: Reminders,
  { nowMs, useUtc }: ShownClock,
): ReadonlyArray<CalendarTask> {
  return reminders
    .filter(hasTime)
    .filter((reminder) => isInCalendar(reminder, nowMs))
    .map((reminder) => ({
      reminder,
      dateKey: toDateKey(reminder.dueAt, useUtc),
      startAt: reminder.dueAt,
      endAt: reminder.dueAt + REMINDER_MINUTES * MINUTE_MS,
      startHour: readStartHour(toClock(reminder.dueAt, useUtc)),
      durationMinutes: REMINDER_MINUTES,
      conflictColumn: 0,
      conflictColumns: 1,
      isCancelled: false,
      rsvpStatus: "accepted",
    }));
}

function isTask(item: CalendarEventItem | CalendarTask): item is CalendarTask {
  return "reminder" in item;
}

/** Puts the events and the tasks of one day next to each other. */
export function placeDay(
  events: ReadonlyArray<CalendarEventItem>,
  tasks: ReadonlyArray<CalendarTask>,
) {
  const placed = recomputeVisibleOverlapColumns<CalendarEventItem | CalendarTask>([
    ...events,
    ...tasks,
  ]);
  return {
    events: placed.filter((item): item is CalendarEventItem => !isTask(item)),
    tasks: placed.filter(isTask),
  };
}

/** Whether the time or the day it was meant for has gone by. */
function isMissed(
  { dueAt, isAllDay }: ReminderSummaryView,
  { nowMs, useUtc }: ShownClock,
): boolean {
  if (dueAt === undefined) return false;
  return isAllDay ? toDateKey(dueAt, useUtc) < toDateKey(nowMs, useUtc) : dueAt <= nowMs;
}

/**
 * What still waits for a time: the missed ones first, then those with only a day, then the rest.
 * One that was ticked here keeps its place.
 */
export function listToDo(
  reminders: Reminders,
  clock: ShownClock,
  tickedIds: ReadonlySet<string>,
): Reminders {
  const never = Number.MAX_SAFE_INTEGER;
  return reminders
    .filter((reminder) =>
      reminder.completed ? tickedIds.has(reminder.id) : !isInCalendar(reminder, clock.nowMs),
    )
    .toSorted(
      (a, b) =>
        Number(isMissed(b, clock)) - Number(isMissed(a, clock)) ||
        (a.dueAt ?? never) - (b.dueAt ?? never) ||
        a.title.localeCompare(b.title),
    );
}

/** When a task without a place in the calendar was meant for, if that is known. */
export function describePlan(reminder: ReminderSummaryView, clock: ShownClock): string | undefined {
  const { dueAt, isAllDay } = reminder;
  const { nowMs, useUtc } = clock;
  if (dueAt === undefined) return undefined;
  const label = formatDayLabel(dueAt, nowMs, useUtc);
  const day = NEAR_DAYS.includes(label) ? label.toLowerCase() : label;
  return `${isMissed(reminder, clock) ? "Was" : "For"} ${isAllDay ? day : `${day}, ${formatClock(dueAt, useUtc)}`}`;
}
