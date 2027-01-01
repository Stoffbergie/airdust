import { formatClock, formatDayLabel, timeOnDay } from "@airdust/shared/inbox/inboxTime";

import type { ReminderSummaryView } from "../../workspace/workspaceTypes.ts";

const JUST_NOW_MS = 60_000;

/** The clock a screen reads dates by. */
export interface ShownClock {
  readonly nowMs: number;
  readonly useUtc: boolean;
}

/** When a reminder is due, such as `Today 16:45`, or only the day for an all-day one. */
export function formatReminderTime(
  due: { readonly dueAt: number; readonly isAllDay: boolean },
  { nowMs, useUtc }: ShownClock,
): string {
  const day = formatDayLabel(due.dueAt, nowMs, useUtc);
  return due.isAllDay ? day : `${day} ${formatClock(due.dueAt, useUtc)}`;
}

/** When a reminder is due, saying so when it is still open and its time or day has passed. */
export function formatDue(
  due: { readonly dueAt: number; readonly isAllDay: boolean; readonly completed: boolean },
  clock: ShownClock,
): string {
  const { nowMs, useUtc } = clock;
  const label = formatReminderTime(due, clock);
  const hasPassed = due.isAllDay ? due.dueAt < timeOnDay(nowMs, {}, useUtc) : due.dueAt <= nowMs;
  return hasPassed && !due.completed ? `Overdue, ${label}` : label;
}

/** When a message was sent: the time today, with the day in front otherwise. */
export function formatSentTime(sentAt: number, { nowMs, useUtc }: ShownClock): string {
  const day = formatDayLabel(sentAt, nowMs, useUtc);
  const time = formatClock(sentAt, useUtc);
  return day === "Today" ? time : `${day}, ${time}`;
}

function formatDone(completedAt: number | undefined, { nowMs, useUtc }: ShownClock): string {
  if (completedAt === undefined) return "Done";
  if (nowMs - completedAt < JUST_NOW_MS) return "Done just now";
  const day = formatDayLabel(completedAt, nowMs, useUtc);
  return `Done ${day === "Today" || day === "Yesterday" ? day.toLowerCase() : day}`;
}

/** The line under a reminder in the list: when it was done, when it is due, or its list. */
export function describeReminder(reminder: ReminderSummaryView, clock: ShownClock): string {
  const { completed, completedAt, dueAt, isAllDay, listName } = reminder;
  if (completed) return formatDone(completedAt, clock);
  return dueAt === undefined ? listName : formatDue({ dueAt, isAllDay, completed }, clock);
}
