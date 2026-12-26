import { type ReactNode, useEffect, useRef, useSyncExternalStore } from "react";

import type { ReminderTools } from "../lib/reminderTools.ts";
import {
  claimJustDoneToken,
  clearJustDoneFor,
  readJustDoneId,
  subscribeJustDoneId,
  writeJustDoneId,
} from "../lib/useReadyReply.ts";
import { useReminderChanges } from "../lib/useReminderChanges.ts";
import type { ReminderSummaryView } from "../lib/workspaceTypes.ts";
import { ReminderPane } from "./ReminderPane.tsx";

function nextDoneState(current: string | null, id: string, isCompleted: boolean): string | null {
  if (isCompleted) return id;
  return current === id ? null : current;
}

/** A reminder opened outside the Reminders section, such as from the inbox. */
export function InboxReminderPane(props: {
  readonly reminder: ReminderSummaryView;
  /** The list it is in, when there is more than one. */
  readonly listName: string | undefined;
  readonly tools: ReminderTools;
  /** The buttons for its row in the inbox. */
  readonly triage?: ReactNode;
  /** True while New Message hides this pane behind it, so another reminder's done state stays. */
  readonly isCovered?: boolean | undefined;
  /** Keeps the reminder open in the inbox pane when completing removes its inbox row. */
  readonly onKeepOpen?: ((id: string, isCompleted: boolean) => void) | undefined;
  /** Clears inbox history pinning when the reminder is deleted. */
  readonly onRemoved?: ((id: string) => void) | undefined;
}) {
  const justDoneId = useSyncExternalStore(subscribeJustDoneId, readJustDoneId);
  const isMountedRef = useRef(true);
  const activeIdRef = useRef(props.reminder.id);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);
  useEffect(() => {
    activeIdRef.current = props.reminder.id;
  }, [props.reminder.id]);
  useEffect(() => {
    if (!props.isCovered && justDoneId !== null && justDoneId !== props.reminder.id) {
      writeJustDoneId(null);
    }
  }, [props.isCovered, justDoneId, props.reminder.id]);
  const { reminders, change, remove } = useReminderChanges({
    reminders: [props.reminder],
    tools: props.tools,
    prepareRemove: (id) => () => {
      clearJustDoneFor(id);
      props.onRemoved?.(id);
    },
    onHoldInPlace: (id, isHeld) => {
      if (isHeld && !isMountedRef.current) return;
      props.onKeepOpen?.(id, isHeld);
    },
    prepareCompleted: (id, isCompleted) => {
      if (!isMountedRef.current) return () => undefined;
      if (activeIdRef.current !== id) {
        return isCompleted ? () => undefined : () => clearJustDoneFor(id);
      }
      const token = claimJustDoneToken(id);
      return () => writeJustDoneId(nextDoneState(readJustDoneId(), id, isCompleted), token);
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
