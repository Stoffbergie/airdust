import type { ReactNode } from "react";

import type { ReminderTools } from "../lib/reminderTools.ts";
import { useAskedValues } from "../lib/useAskedValues.ts";
import type { ReminderChange } from "../lib/useReminderChanges.ts";
import type { ReminderSummaryView } from "../lib/workspaceTypes.ts";
import { ReminderDetailPane } from "./ReminderDetailPane.tsx";
import { ReminderHeader } from "./ReminderHeader.tsx";

interface ReminderPaneProps {
  readonly reminder: ReminderSummaryView;
  /** The name of its list, when there is more than one. */
  readonly listName?: string | undefined;
  readonly tools: ReminderTools;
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
      <ReminderDetailPane
        key={reminder.id}
        reminder={reminder}
        listName={props.listName}
        tools={tools}
      />
    </main>
  );
}
