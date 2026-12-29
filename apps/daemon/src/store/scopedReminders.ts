import type { DatabaseSync } from "node:sqlite";

import { sqlGet } from "./queryRows.ts";
import { resolveDueTime } from "./reminderDue.ts";
import { formatLocalIso } from "./ScopedItem.ts";

/** Tells whether a reminder is done, and when it is due when it has a date. */
export function describeReminderState(
  db: DatabaseSync,
  itemId: string,
): Record<string, unknown> | undefined {
  const reminder = sqlGet<{
    readonly completed: number;
    readonly due_at: number | null;
    readonly is_all_day: number;
  }>(
    db,
    `SELECT r.completed, r.due_at, r.is_all_day FROM items i
     JOIN reminders_index r ON r.id = i.thread_id WHERE i.id = ? AND i.source = 'reminders'`,
    itemId,
  );
  if (reminder === undefined) return undefined;
  const { completed, due_at: dueAt, is_all_day: isAllDay } = reminder;
  const due = dueAt === null ? undefined : { dueAt, isAllDay: isAllDay === 1 };
  return {
    state: completed === 1 ? "done" : "open",
    dueAt: due && formatLocalIso(resolveDueTime(due)),
  };
}
