import { type ReactNode, useEffect, useRef, useSyncExternalStore } from "react";

import { changeMark, useAskedFlag } from "../lib/inboxMarks.ts";
import type { ReminderTools } from "../lib/reminderTools.ts";
import {
  claimJustDoneToken,
  clearJustDoneFor,
  readJustDoneId,
  subscribeJustDoneId,
  writeJustDoneId,
} from "../lib/useReadyReply.ts";
import { useReminderChanges } from "../lib/useReminderChanges.ts";
import type { InboxItem, ReminderSummaryView } from "../lib/workspaceTypes.ts";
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
  /** Its row in the inbox. */
  readonly inboxItem?: InboxItem | undefined;
  /** The buttons for its row in the inbox. */
  readonly triage?: ReactNode;
  /** Keeps the reminder open in the inbox pane when completing removes its inbox row. */
  readonly onKeepOpen?: ((id: string, isCompleted: boolean) => void) | undefined;
  /** Clears inbox history pinning when the reminder is deleted. */
  readonly onRemoved?: ((id: string) => void) | undefined;
}) {
  const askedFlag = useAskedFlag(props.inboxItem);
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
    if (justDoneId !== null && justDoneId !== props.reminder.id) {
      writeJustDoneId(null);
    }
  }, [justDoneId, props.reminder.id]);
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
  const reminder = reminders[0] ?? props.reminder;
  const { inboxItem, tools } = props;
  const flagWithRow = (id: string, isFlagged: boolean) =>
    inboxItem === undefined
      ? tools.onFlag(id, isFlagged)
      : changeMark(inboxItem, { name: "flagged", isOn: isFlagged }, (isOn) =>
          tools.onFlag(id, isOn),
        );
  return (
    <ReminderPane
      reminder={{ ...reminder, flagged: askedFlag ?? reminder.flagged }}
      listName={props.listName}
      tools={{ ...tools, onFlag: flagWithRow }}
      isJustDone={justDoneId === props.reminder.id}
      triage={props.triage}
      onChange={(changed, asked) => void change(changed, asked)}
      onDelete={(removed) => void remove(removed)}
    />
  );
}
