import type { ReminderSummaryView } from "../../workspace/workspaceTypes.ts";

type Reminders = ReadonlyArray<ReminderSummaryView>;

function byDueTime(a: ReminderSummaryView, b: ReminderSummaryView): number {
  const never = Number.MAX_SAFE_INTEGER;
  return (a.dueAt ?? never) - (b.dueAt ?? never) || a.title.localeCompare(b.title);
}

function byDoneTime(a: ReminderSummaryView, b: ReminderSummaryView): number {
  return (b.completedAt ?? 0) - (a.completedAt ?? 0) || a.title.localeCompare(b.title);
}

/**
 * Splits reminders into the ones to do, soonest first, and the ones done, newest first. One that
 * was ticked just now keeps its place among the ones to do.
 */
export function splitReminders(
  reminders: Reminders,
  justDoneId: string | null,
): { readonly toDo: Reminders; readonly done: Reminders } {
  const isToDo = (reminder: ReminderSummaryView) =>
    !reminder.completed || reminder.id === justDoneId;
  return {
    toDo: reminders.filter(isToDo).toSorted(byDueTime),
    done: reminders.filter((reminder) => !isToDo(reminder)).toSorted(byDoneTime),
  };
}

/** The names of the lists that the reminders are in. */
/** Names a list of reminders on screen, for what is said about its rows. */
export function readRemindersKey(listName: string): string {
  return `reminders ${listName}`;
}

export function readListNames(reminders: Reminders): ReadonlyArray<string> {
  const names = new Set(reminders.map(({ listName }) => listName));
  return [...names].toSorted((a, b) => a.localeCompare(b));
}

/** The reminder after the given one, or the one before it at the end of the list. */
export function findNeighbourId(rows: Reminders, reminderId: string): string | null {
  const index = rows.findIndex(({ id }) => id === reminderId);
  return (rows[index + 1] ?? rows[index - 1])?.id ?? null;
}
