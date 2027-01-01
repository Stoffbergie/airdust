import { useState } from "react";

import { Icon } from "../../../ui/icons/icon.tsx";
import { PopPanel } from "../../../ui/popups/pop-panel.tsx";
import type { ReminderSummaryView } from "../../../workspace/workspaceTypes.ts";
import { TaskTick } from "../../reminders/TaskTick.tsx";
import { TaskTimeChoices } from "../../reminders/TaskTimeChoices.tsx";
import { describePlan } from "./calendarTasks.ts";
import type { CalendarTasks } from "./useCalendarTasks.ts";

function AddTime(props: { readonly reminder: ReminderSummaryView; readonly tasks: CalendarTasks }) {
  const { reminder, tasks } = props;
  const [isOpen, setIsOpen] = useState(false);
  return (
    <PopPanel
      label={`Time for ${reminder.title}`}
      className="w-[292px] p-1.5"
      align="end"
      isOpen={isOpen}
      onOpenChange={setIsOpen}
      trigger={
        <button
          type="button"
          aria-label={`Add time to ${reminder.title}`}
          onPointerDown={(event) => event.stopPropagation()}
          className="airdust-press h-6 shrink-0 cursor-pointer rounded-full bg-soft px-2.5 text-[12px] font-semibold text-ink-secondary hover:bg-soft-strong hover:text-ink aria-expanded:bg-soft-strong"
        >
          Add time
        </button>
      }
    >
      <TaskTimeChoices
        clock={tasks.clock}
        revision={tasks.revision}
        taken={tasks.inCalendar}
        onPick={(dueAt) => {
          setIsOpen(false);
          tasks.onPickTime(reminder, dueAt);
        }}
      />
    </PopPanel>
  );
}

function ToDoRow(props: { readonly reminder: ReminderSummaryView; readonly tasks: CalendarTasks }) {
  const { reminder, tasks } = props;
  const plan = describePlan(reminder, tasks.clock);
  const isDragged = tasks.draggedId === reminder.id;
  return (
    <li
      data-todo-row={reminder.id}
      onPointerDown={(event) => tasks.onGrab(event, reminder)}
      className={`flex touch-pan-y items-start gap-2.5 rounded-[9px] px-2.5 py-2 select-none hover:bg-surface-hover ${isDragged ? "opacity-45" : ""}`}
    >
      <span className="inline-flex h-6 items-center">
        <TaskTick
          label={reminder.title}
          isDone={reminder.completed}
          onChange={(isDone) => tasks.onTickToDo(reminder, isDone)}
        />
      </span>
      <button
        type="button"
        onClick={() => tasks.onOpen(reminder.id)}
        className="min-w-0 flex-1 cursor-pointer text-left"
      >
        <span
          className={`line-clamp-2 text-[13.5px] leading-6 [overflow-wrap:anywhere] ${reminder.completed ? "text-ink-muted line-through" : "font-medium text-ink"}`}
        >
          {reminder.title}
        </span>
        {plan !== undefined && (
          <span className="block truncate text-[12px] text-ink-muted tabular-nums">{plan}</span>
        )}
      </button>
      {reminder.flagged && (
        <span className="inline-flex h-6 items-center text-flag">
          <Icon name="flag" size="tiny" filled label="Flagged" />
        </span>
      )}
      {!reminder.completed && <AddTime reminder={reminder} tasks={tasks} />}
    </li>
  );
}

/** The line to type a new task in. What is not added yet stands under it. */
function NewTask({ newTask }: { readonly newTask: CalendarTasks["newTask"] }) {
  return (
    <div className="max-h-1/2 shrink-0 overflow-y-auto px-2">
      <div className="flex h-10 items-center gap-2.5 px-2.5 text-ink-muted">
        <Icon name="plus" />
        <input
          value={newTask.words}
          maxLength={500}
          aria-label="New task"
          placeholder="New task"
          onChange={(event) => newTask.setWords(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing) newTask.onAdd();
          }}
          className="min-w-0 flex-1 bg-transparent text-[13.5px] text-ink outline-none placeholder:text-ink-muted"
        />
      </div>
      {newTask.unadded.map(([title, state]) => (
        <div key={title} className="flex items-center gap-2 py-2 pr-2.5 pl-9">
          <span className="min-w-0 flex-1 truncate text-[13.5px] leading-6 text-ink-muted">
            {title}
          </span>
          {state === "refused" && (
            <button
              type="button"
              aria-label={`Try again to add ${title}`}
              onClick={() => newTask.onRetry(title)}
              className="airdust-press h-6 shrink-0 cursor-pointer rounded-full bg-soft px-2.5 text-[12px] font-semibold text-ink-secondary hover:bg-soft-strong hover:text-ink"
            >
              Try again
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

/** The tasks that wait for a time, beside the calendar they can be dragged into. */
export function TodoPane(props: { readonly tasks: CalendarTasks; readonly onOpenAll: () => void }) {
  const { tasks } = props;
  return (
    <section
      aria-label="To do"
      className="flex min-h-0 w-[280px] shrink-0 flex-col border-l border-hairline"
    >
      <header className="flex h-[42px] shrink-0 items-center justify-between pr-2 pl-[18px]">
        <h3 className="text-[14.5px] font-[650] text-ink">To do</h3>
        <button
          type="button"
          onClick={props.onOpenAll}
          className="airdust-press h-7 cursor-pointer rounded-full px-2.5 text-[12.5px] font-medium text-ink-muted hover:bg-soft hover:text-ink"
        >
          All reminders
        </button>
      </header>
      <NewTask newTask={tasks.newTask} />
      {tasks.toDo.length === 0 ? (
        <p className="px-[18px] py-2 text-[13px] text-ink-muted">Nothing waits for a time</p>
      ) : (
        <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
          {tasks.toDo.map((reminder) => (
            <ToDoRow key={reminder.id} reminder={reminder} tasks={tasks} />
          ))}
        </ul>
      )}
    </section>
  );
}
