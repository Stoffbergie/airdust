import { TaskTick } from "../../reminders/TaskTick.tsx";
import { formatHourOfDay } from "../meeting/meetingTimes.ts";
import type { CalendarTask } from "./calendarTasks.ts";
import type { CalendarTasks } from "./useCalendarTasks.ts";

/** A task at its time in the calendar: ticked in place, dragged to another time, opened by a press. */
export function CalendarTaskBlock(props: {
  readonly task: CalendarTask;
  readonly tasks: CalendarTasks;
  readonly hourHeight: number;
}) {
  const { task, tasks, hourHeight } = props;
  const { reminder } = task;
  const isDragged = tasks.draggedId === reminder.id;
  const widthPct = 100 / task.conflictColumns;
  const time = formatHourOfDay(task.startHour);
  const look = reminder.completed ? "text-ink-muted line-through" : "text-ink";
  return (
    <div
      data-task-block={reminder.id}
      onPointerDown={(event) => tasks.onGrab(event, reminder)}
      title={`${reminder.title} (${time})`}
      style={{
        top: `${String(task.startHour * hourHeight)}px`,
        height: `${String((task.durationMinutes / 60) * hourHeight - 2)}px`,
        left: `calc(${String(task.conflictColumn * widthPct)}% + 2px)`,
        width: `calc(${String(widthPct)}% - 4px)`,
      }}
      className={`absolute flex touch-none items-center gap-1.5 overflow-hidden rounded-[7px] bg-[color-mix(in_oklab,var(--ink)_9%,var(--sheet-canvas))] px-[7px] select-none ${isDragged ? "z-[7] cursor-grabbing opacity-80" : ""}`}
    >
      <TaskTick
        label={reminder.title}
        isDone={reminder.completed}
        onChange={(isDone) => tasks.onTick(reminder, isDone)}
      />
      <button
        type="button"
        onClick={() => tasks.onOpen(reminder.id)}
        className={`h-full min-w-0 flex-1 cursor-pointer truncate text-left text-[12px] font-semibold tracking-[-0.01em] ${look}`}
      >
        {reminder.title}
      </button>
    </div>
  );
}
