// @effect-diagnostics globalDate:off
import { formatClock } from "@airdust/shared/inbox/inboxTime";

import { DAY_MS } from "../../../store/queryRows.ts";

const DAY = { day: "numeric", month: "short", timeZone: "UTC" } as const;
const DAY_THIS_YEAR = new Intl.DateTimeFormat("en-GB", DAY);
const DAY_IN_ANOTHER_YEAR = new Intl.DateTimeFormat("en-GB", { ...DAY, year: "numeric" });

/** When a reminder is due. For an all-day reminder `dueAt` is midnight UTC of the calendar day. */
export interface ReminderDue {
  readonly dueAt: number;
  readonly isAllDay: boolean;
}

/** Returns the moment a reminder becomes due here, which is local midnight for an all-day one. */
export function resolveDueTime(due: ReminderDue): number {
  if (!due.isAllDay) return due.dueAt;
  const day = new Date(due.dueAt);
  return new Date(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate()).getTime();
}

/** An all-day reminder is overdue once its day has passed. */
export function isReminderOverdue(due: ReminderDue, nowMs: number): boolean {
  const today = new Date(nowMs).setHours(0, 0, 0, 0);
  return due.isAllDay ? resolveDueTime(due) < today : due.dueAt <= nowMs;
}

function formatDay(time: number, nowMs: number): string {
  const today = new Date(nowMs).setHours(0, 0, 0, 0);
  const daysAhead = Math.round((new Date(time).setHours(0, 0, 0, 0) - today) / DAY_MS);
  if (daysAhead === 0) return "Today";
  if (daysAhead === 1) return "Tomorrow";
  if (daysAhead === -1) return "Yesterday";
  const day = new Date(time);
  const isThisYear = day.getFullYear() === new Date(nowMs).getFullYear();
  const label = isThisYear ? DAY_THIS_YEAR : DAY_IN_ANOTHER_YEAR;
  return label.format(Date.UTC(day.getFullYear(), day.getMonth(), day.getDate()));
}

/** Formats a due date for a narrow column: the time today, the day otherwise. */
export function formatDueShort(due: ReminderDue, nowMs: number): string {
  const time = resolveDueTime(due);
  const day = formatDay(time, nowMs);
  return day === "Today" && !due.isAllDay ? formatClock(time) : day;
}

/** Formats a due date with its day and time, saying so when an open reminder is overdue. */
export function formatDueLong(due: ReminderDue, nowMs: number, isCompleted: boolean): string {
  const time = resolveDueTime(due);
  const day = formatDay(time, nowMs);
  const label = due.isAllDay ? day : `${day} ${formatClock(time)}`;
  return !isCompleted && isReminderOverdue(due, nowMs) ? `Overdue, ${label}` : label;
}

/** Says when an open reminder is due in a few words, such as `Due tomorrow, 09:00`. */
export function describeDue(due: ReminderDue, nowMs: number): string {
  const time = resolveDueTime(due);
  const day = formatDay(time, nowMs).replace(/^(?:To|Yes)/, (start) => start.toLowerCase());
  const label = due.isAllDay ? day : `${day}, ${formatClock(time)}`;
  return isReminderOverdue(due, nowMs) ? `Was due ${label}` : `Due ${label}`;
}
