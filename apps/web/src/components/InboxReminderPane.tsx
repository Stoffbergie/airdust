import { type ReactNode, useEffect, useRef, useState } from "react";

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
  /** Keeps the reminder open in the inbox pane when completing removes its inbox row. */
  readonly onKeepOpen?: ((id: string, isCompleted: boolean) => void) | undefined;
  /** Clears inbox history pinning when the reminder is deleted. */
  readonly onRemoved?: ((id: string) => void) | undefined;
}) {
  const [justDoneId, setJustDoneId] = useState<string | null>(null);
  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);
  if (justDoneId !== null && justDoneId !== props.reminder.id) setJustDoneId(null);
  const { reminders, change, remove } = useReminderChanges({
    reminders: [props.reminder],
    tools: props.tools,
    prepareRemove: (id) => () => props.onRemoved?.(id),
    onHoldInPlace: (id, isHeld) => {
      if (isHeld && !isMountedRef.current) return;
      props.onKeepOpen?.(id, isHeld);
    },
    onCompleted: (id, isCompleted) => {
      if (!isMountedRef.current) return;
      setJustDoneId((current) => {
        if (isCompleted) return id;
        return current === id ? null : current;
      });
    },
  });
  return (
    <ReminderPane
      reminder={reminders[0] ?? props.reminder}
      listName={props.listName}
      tools={props.tools}
      isJustDone={justDoneId === props.reminder.id}
      triage={props.triage}
      onChange={(reminder, asked) => void change(reminder, asked)}
      onDelete={(reminder) => void remove(reminder)}
    />
  );
}
