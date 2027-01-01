import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { ReminderChangeResult } from "@airdust/contracts";

import { tell } from "../headerNotices.ts";
import { showFailure } from "../notices.ts";
import { offerReminderAccess } from "../reminderAccess.ts";
import { isLineWithoutTime, type LineTick, readLineText, readReminderId } from "./lineTicks.ts";
import { applyNoteUpdate } from "./noteBadgeUpdates.ts";
import { findReminderLineById } from "./noteFormatting.ts";
import {
  addReminder,
  type NoteReminders,
  readFreshKnownReminder,
  SAMPLE_MODE_MESSAGE,
} from "./noteReminders.ts";
import type { NoteWriting } from "./noteWriting.ts";

/** Reminders whose line is being given the tick they have already. */
const followingIds = new Set<string>();

/** Makes a checklist line a reminder at a time. */
export function addLineTime(
  writing: NoteWriting,
  asked: { readonly blockId: string; readonly dueAt: number },
  reminders: NoteReminders,
): void {
  const { blockId, dueAt } = asked;
  const block = writing.text.blocks.find(({ id }) => id === blockId);
  if (!isLineWithoutTime(block)) return;
  const reminder = { title: readLineText(block), notes: undefined, dueAt, line: { blockId } };
  void addReminder(writing, reminder, reminders);
}

/**
 * Gives a line the tick of its reminder, without asking Apple Reminders for it. Returns whether
 * that line is still there.
 */
async function showTick(noteId: string, { reminderId, isDone }: LineTick): Promise<boolean> {
  followingIds.add(reminderId);
  return applyNoteUpdate(
    noteId,
    (blocks) => findReminderLineById(blocks, reminderId) !== undefined,
    (state) => ({
      ...state,
      blocks: state.blocks.map((block) =>
        readReminderId(block) === reminderId ? { ...block, isDone } : block,
      ),
    }),
  ).finally(() => followingIds.delete(reminderId));
}

/**
 * Ticks the reminder of a line too. The line goes back to what the reminder is when Apple Reminders
 * does not take that, or has to be allowed first.
 */
export async function tickReminderOfLine(
  noteId: string,
  tick: LineTick,
  reminders: NoteReminders,
): Promise<void> {
  const { reminderId, isDone } = tick;
  if (followingIds.has(reminderId)) return;
  const reminder =
    reminders.list.find(({ id }) => id === reminderId) ?? readFreshKnownReminder(reminderId);
  if (reminder === undefined) {
    tell("Only this line changed, as Airdust does not show its reminder");
    return;
  }
  const { title, completed = false } = reminder;
  const takeBack = () => showTick(noteId, { reminderId, isDone: completed });
  const askAccess = () =>
    offerReminderAccess(`Allow Airdust to change “${title}” in Apple Reminders?`, {
      isAllowed: reminders.isChangeAllowed,
      onAllowChanges: reminders.onAllowChanges,
      retry: async () => {
        if (!(await showTick(noteId, tick))) return;
        await tickReminderOfLine(noteId, tick, { ...reminders, isChangeAllowed: true });
      },
    });
  if (!reminders.isChangeAllowed) {
    if (reminders.isSampleMode === true) tell(SAMPLE_MODE_MESSAGE);
    else askAccess();
    await takeBack();
    return;
  }
  try {
    const { state, readBack } = await callDaemonRpc<ReminderChangeResult>("reminders.change", {
      id: reminderId,
      title,
      isCompleted: isDone,
    });
    if (readBack !== undefined) {
      if (readBack.isCompleted !== isDone) {
        await showTick(noteId, { reminderId, isDone: readBack.isCompleted });
      }
      return;
    }
    if (state === "needs_access") askAccess();
    if (state === "changed") tell("Apple Reminders does not show this change yet");
    await takeBack();
  } catch (error) {
    showFailure(error, "Apple Reminders did not accept this change");
    await takeBack();
  }
}
