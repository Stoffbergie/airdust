import type { DatabaseSync } from "node:sqlite";

import { sqlGet } from "../../../store/queryRows.ts";
import { resolveDueTime } from "../../reminders/store/reminderDue.ts";
import { formatLocalIso } from "./ScopedItem.ts";

/**
 * Tells whether the reminder of a search result or inbox entry is done, and when it is due when it
 * has a date: only the day when it is due all day.
 */
export function describeReminderState(
  db: DatabaseSync,
  entryId: string,
): Record<string, unknown> | undefined {
  const reminder = sqlGet<{
    readonly completed: number;
    readonly due_at: number | null;
    readonly is_all_day: number;
  }>(
    db,
    `SELECT completed, due_at, is_all_day FROM reminders_index WHERE id IN (
       SELECT thread_id FROM items WHERE id = ?1 AND source = 'reminders'
       UNION ALL SELECT thread_id FROM inbox_items WHERE id = ?1 AND source = 'reminders')`,
    entryId,
  );
  if (reminder === undefined) return undefined;
  const { due_at: dueAt } = reminder;
  const completed = reminder.completed === 1;
  if (dueAt === null) return { completed };
  const isAllDay = reminder.is_all_day === 1;
  const due = formatLocalIso(resolveDueTime({ dueAt, isAllDay }));
  return { completed, dueAt: isAllDay ? due.slice(0, 10) : due };
}
