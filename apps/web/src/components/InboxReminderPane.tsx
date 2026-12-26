import type { ReactNode } from "react";

import type { ReminderTools } from "../lib/reminderTools.ts";
import { useReminderChanges } from "../lib/useReminderChanges.ts";
import type { ReminderSummaryView } from "../lib/workspaceTypes.ts";
import { ReminderPane } from "./ReminderPane.tsx";

/** A reminder opened outside the Reminders section, such as from the inbox. */
export function InboxReminderPane(props: {
  readonly reminder: ReminderSummaryView;
  /** The list it is in, when there is more than one. */
  readonly listName: string | undefined;
  readonly tools: ReminderTools;
  /** The buttons for its row in the inbox. */
  readonly triage?: ReactNode;
}) {
  const { reminders, change, remove } = useReminderChanges({
    reminders: [props.reminder],
    tools: props.tools,
  });
  return (
    <ReminderPane
      reminder={reminders[0] ?? props.reminder}
      listName={props.listName}
      tools={props.tools}
      triage={props.triage}
      onChange={(reminder, asked) => void change(reminder, asked)}
      onDelete={(reminder) => void remove(reminder)}
    />
  );
}
