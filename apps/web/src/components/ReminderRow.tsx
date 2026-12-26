import { Flag } from "lucide-react";
import { memo } from "react";

import type { ReminderSummaryView } from "../lib/workspaceTypes.ts";
import { ReminderTick } from "./ReminderTick.tsx";

export const REMINDER_ROW_HEIGHT = 55;

/** One reminder in the list, with a tick of its own. */
export const ReminderRow = memo(function ReminderRow(props: {
  readonly reminder: ReminderSummaryView;
  readonly isOpen: boolean;
  /** When it is due or was done. */
  readonly detail: string;
  readonly onOpen: (reminderId: string) => void;
  readonly onTick: (reminder: ReminderSummaryView, isDone: boolean) => void;
}) {
  const { reminder, isOpen } = props;
  const { completed, title } = reminder;
  return (
    <div
      data-row-id={reminder.id}
      style={{ height: REMINDER_ROW_HEIGHT }}
      className={`relative flex shrink-0 scroll-my-1 items-start gap-[11px] rounded-[9px] px-3 py-[9px] ${
        isOpen ? "bg-surface-selected" : "hover:bg-surface-hover"
      }`}
    >
      <ReminderTick
        label={title}
        isDone={completed}
        onChange={(isDone) => props.onTick(reminder, isDone)}
        className="relative z-[1] mt-px"
      />
      <button
        type="button"
        aria-current={isOpen}
        onClick={() => props.onOpen(reminder.id)}
        className="min-w-0 flex-1 cursor-pointer text-left outline-none after:absolute after:inset-0 after:rounded-[9px] focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-[var(--focus-ring)]"
      >
        <span
          className={`block truncate text-[13.5px] leading-[19px] font-medium ${
            completed ? "text-ink-muted line-through" : "text-ink"
          }`}
        >
          {title}
        </span>
        <span className="block truncate text-[12.5px] leading-[18px] text-ink-muted tabular-nums">
          {props.detail}
        </span>
      </button>
      {reminder.flagged && (
        <Flag
          size={13}
          role="img"
          aria-label="Flagged"
          className="mt-[3px] shrink-0 fill-flag text-flag"
        />
      )}
    </div>
  );
});
