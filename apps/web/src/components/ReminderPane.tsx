import type { ReactNode } from "react";

import type { ReminderTools } from "../lib/reminderTools.ts";
import { useAskedValues } from "../lib/useAskedValues.ts";
import type { ReminderChange } from "../lib/useReminderChanges.ts";
import type { ReminderSummaryView } from "../lib/workspaceTypes.ts";
import { ReminderDay } from "./ReminderDay.tsx";
import { ReminderDetailPane } from "./ReminderDetailPane.tsx";
import { ReminderHeader } from "./ReminderHeader.tsx";

interface ReminderPaneProps {
  readonly reminder: ReminderSummaryView;
  /** The name of its list, when there is more than one. */
  readonly listName?: string | undefined;
  readonly tools: ReminderTools;
  /** Whether it was ticked here and is still open since. */
  readonly isJustDone: boolean;
  readonly triage?: ReactNode;
  readonly onChange: (reminder: ReminderSummaryView, change: ReminderChange) => void;
  readonly onDelete: (reminder: ReminderSummaryView) => void;
}

/** One open reminder, with its top bar. */
export function ReminderPane({ reminder, tools, ...props }: ReminderPaneProps) {
  const { asked, ask } = useAskedValues<{ readonly isFlagged: boolean }>();
  const isFlagged = asked.get(reminder.id)?.value.isFlagged ?? reminder.flagged;
  const flag = async () => {
    const giveWay = ask(reminder.id, { isFlagged: !isFlagged });
    if (await tools.onFlag(reminder.id, !isFlagged)) await tools.whenCurrent();
    giveWay();
  };
  return (
    <main className="airdust-sheet-canvas flex min-w-0 flex-col overflow-hidden">
      <ReminderHeader
        reminder={reminder}
        isFlagged={isFlagged}
        triage={props.triage}
        onTick={(completed) => props.onChange(reminder, { completed })}
        onOpenInReminders={
          tools.onOpenInReminders === undefined
            ? undefined
            : () => tools.onOpenInReminders?.(reminder)
        }
        onFlag={() => void flag()}
        onDelete={() => props.onDelete(reminder)}
      />
      <div className="@container min-h-0 flex-1">
        <div className="flex h-full @max-[640px]:flex-col">
          <ReminderDetailPane
            key={reminder.id}
            reminder={reminder}
            listName={props.listName}
            tools={tools}
            isJustDone={props.isJustDone}
          />
          <ReminderDay
            key={`day-${reminder.id}`}
            reminder={reminder}
            tools={tools}
            onMove={(dueAt) => props.onChange(reminder, { dueAt, isAllDay: false })}
          />
        </div>
      </div>
    </main>
  );
}
