import { type PointerEvent, useState } from "react";

import { toDateKey } from "./calendarDates.ts";
import { listToDo, placeTasks } from "./calendarTasks.ts";
import type { ReminderTools } from "./reminderTools.ts";
import { useClock } from "./useClock.ts";
import { useNewTask } from "./useNewTask.ts";
import { useReminderChanges } from "./useReminderChanges.ts";
import { useTaskDrag } from "./useTaskDrag.ts";
import type { ReminderSummaryView } from "./workspaceTypes.ts";

const NO_TICKS: ReadonlySet<string> = new Set();

/** The reminders of the person in the calendar: those with a time, and those that wait for one. */
export function useCalendarTasks(options: {
  readonly reminders: ReadonlyArray<ReminderSummaryView>;
  readonly tools: ReminderTools;
  readonly onOpen: (reminderId: string) => void;
  /** Shows the day a task was given a time on. */
  readonly onShowDay: (dateKey: string) => void;
}) {
  const { tools, onOpen } = options;
  const { useUtc, nowMs: fixedNowMs } = tools.clock;
  const clock = useClock(useUtc ? fixedNowMs : undefined);
  const [tickedIds, setTickedIds] = useState(NO_TICKS);
  const { reminders, change } = useReminderChanges({ reminders: options.reminders, tools });
  const setTime = (reminder: ReminderSummaryView, dueAt: number) =>
    void change(reminder, { dueAt, isAllDay: false });
  const newTask = useNewTask(tools);
  const { drag, grab } = useTaskDrag(clock, setTime);

  const shown =
    drag?.dueAt === undefined
      ? reminders
      : reminders.map((reminder) =>
          reminder.id === drag.reminder.id
            ? { ...reminder, dueAt: drag.dueAt, isAllDay: false }
            : reminder,
        );
  const isTickedInToDo = ({ id, completed }: ReminderSummaryView) => completed && tickedIds.has(id);
  const inCalendar = placeTasks(
    shown.filter((reminder) => !isTickedInToDo(reminder)),
    clock,
  );
  const toDo = listToDo(reminders, clock, tickedIds);

  return {
    clock,
    inCalendar,
    toDo,
    newTask,
    revision: tools.revision,
    draggedId: drag?.reminder.id,
    onGrab: (event: PointerEvent<HTMLElement>, reminder: ReminderSummaryView) =>
      grab(event, reminder),
    onOpen,
    onPickTime: (reminder: ReminderSummaryView, dueAt: number) => {
      setTime(reminder, dueAt);
      options.onShowDay(toDateKey(dueAt, useUtc));
    },
    onTick: (reminder: ReminderSummaryView, completed: boolean) => {
      setTickedIds((ids) => new Set([...ids].filter((id) => id !== reminder.id)));
      void change(reminder, { completed });
    },
    onTickToDo: (reminder: ReminderSummaryView, completed: boolean) => {
      setTickedIds((ids) => new Set([...ids, reminder.id]));
      void change(reminder, { completed });
    },
  };
}

/** What the calendar shows of the reminders, as `useCalendarTasks` gives it. */
export type CalendarTasks = ReturnType<typeof useCalendarTasks>;
