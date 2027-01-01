// @effect-diagnostics globalDate:off
import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { NoteBlock } from "@airdust/contracts";
import { formatClock, timeOnDay } from "@airdust/shared/inbox/inboxTime";

import { tell } from "../../window/headerNotices.ts";
import { showFailure } from "../../window/notices.ts";
import type { ReminderSummaryView } from "../../workspace/workspaceTypes.ts";
import { nameDay } from "../calendar/meeting/meetingAsk.ts";
import { offerReminderAccess } from "../reminders/reminderAccess.ts";
import type { ShownClock } from "../reminders/reminderLabels.ts";
import {
  markReminderDeletedInClipboard,
  unmarkReminderDeletedInClipboard,
} from "./editor/noteClipboard.ts";
import {
  appendReminderBadge,
  dropReminderBadge,
  findReminderLineById,
  findSelectedReminderLine,
  hasReminderOnLine,
  listSelectedTexts,
} from "./editor/noteFormatting.ts";
import { NoteWriting } from "./editor/noteWriting.ts";
import { applyNoteUpdate } from "./noteBadgeUpdates.ts";
import type { NotePoint } from "./noteState.ts";

const REMIND_HOUR = 9;
export const SAMPLE_MODE_MESSAGE = "Sample mode cannot change Apple Reminders.";
const KNOWN_REMINDER_TTL_MS = 10_000;

/** What a note needs to put something in Apple Reminders. */
export interface NoteReminders {
  readonly list: ReadonlyArray<ReminderSummaryView>;
  readonly clock: ShownClock;
  /** Goes up whenever the workspace has loaded something newer. */
  readonly revision: number;
  /** Whether the person allowed changes to Apple Reminders. */
  readonly isChangeAllowed: boolean;
  /** Whether the workspace is running in read-only sample mode. */
  readonly isSampleMode?: boolean;
  /** Asks the person to allow them. Returns whether they did. */
  readonly onAllowChanges: () => Promise<boolean>;
}

type Line = Pick<NotePoint, "blockId" | "cell">;

interface AskedReminder {
  readonly title: string;
  readonly notes: string | undefined;
  readonly dueAt: number;
  /** The line that says when the reminder is due. */
  readonly line: Line;
}

interface KnownReminder {
  readonly id: string;
  readonly title: string;
  readonly dueAt?: number | undefined;
  readonly completed?: boolean;
  readonly recordedAt?: number;
}

/** Notes with a reminder that is being made or deleted, so that a second click does nothing. */
const busyNotes = new WeakSet<NoteWriting>();
/** Lines with an in-flight reminder create, surviving note close/reopen to prevent duplicates. */
const addingLines = new Set<string>();
/** Recently created reminders kept briefly until the next workspace snapshot lists them. */
const knownReminders = new Map<string, KnownReminder>();
const deletedReminderIds = new Set<string>();

function readLiveBlocks(writing: NoteWriting): ReadonlyArray<NoteBlock> {
  const live = NoteWriting.findOpen(writing.id);
  return live !== undefined && !live.isClosed
    ? live.text.blocks
    : writing.editor.readState().blocks;
}

function recordDeletedReminder(reminderId: string): void {
  deletedReminderIds.add(reminderId);
  if (deletedReminderIds.size > 100) {
    const oldest = deletedReminderIds.values().next().value;
    if (oldest !== undefined) deletedReminderIds.delete(oldest);
  }
  markReminderDeletedInClipboard(reminderId);
}

/** Finds a reminder that was made just now and is not in the workspace yet. */
export function readFreshKnownReminder(reminderId: string): KnownReminder | undefined {
  const known = knownReminders.get(reminderId);
  if (known === undefined) return undefined;
  if (Date.now() - (known.recordedAt ?? 0) > KNOWN_REMINDER_TTL_MS) {
    knownReminders.delete(reminderId);
    return undefined;
  }
  return known;
}

/** Tells whether a linked reminder still exists in Apple Reminders (or was just created). */
export function isKnownReminder(
  list: ReadonlyArray<ReminderSummaryView>,
  reminderId: string,
): boolean {
  if (list.some(({ id }) => id === reminderId)) {
    knownReminders.delete(reminderId);
    return true;
  }
  return readFreshKnownReminder(reminderId) !== undefined;
}

function formatBadgeText(dueAt: number | undefined): string {
  return dueAt === undefined ? "Reminder" : `${nameDay(dueAt, false)} ${formatClock(dueAt)}`;
}

/** Says at the end of a line when its reminder is due. By date, as a note is read on other days. */
async function showReminder(
  noteId: string,
  line: Line,
  dueAt: number | undefined,
  reminderId: string,
): Promise<void> {
  const text = formatBadgeText(dueAt);
  const updated = await applyNoteUpdate(
    noteId,
    (blocks) => blocks.some((block) => block.id === line.blockId),
    (state) =>
      findReminderLineById(state.blocks, reminderId) !== undefined
        ? state
        : appendReminderBadge(state, line, text, reminderId),
  );
  if (!updated) tell(`Reminder set for ${text}`);
}

/** Puts a line in Apple Reminders, and says at its end when it is due. */
export async function addReminder(
  writing: NoteWriting,
  asked: AskedReminder,
  reminders: NoteReminders,
): Promise<void> {
  const { title, notes, dueAt, line } = asked;
  if (reminders.isSampleMode === true && !reminders.isChangeAllowed) {
    tell(SAMPLE_MODE_MESSAGE);
    return;
  }
  const askAccess = () =>
    offerReminderAccess(`Allow Airdust to add “${title}” to Apple Reminders?`, {
      ...reminders,
      kind: "add",
      isAllowed: reminders.isChangeAllowed,
      retry: () =>
        changeOnce(writing, () =>
          addReminder(writing, asked, { ...reminders, isChangeAllowed: true }),
        ),
    });
  if (!reminders.isChangeAllowed) return askAccess();
  if (hasReminderOnLine(readLiveBlocks(writing), line)) return;
  const lineKey = `${writing.id}:${line.blockId}:${line.cell?.row ?? ""},${line.cell?.column ?? ""}`;
  if (addingLines.has(lineKey)) return;
  addingLines.add(lineKey);
  try {
    if (!(await writing.save())) {
      tell("Save this note before setting a reminder.");
      return;
    }
    const { id } = await callDaemonRpc<{ readonly id?: string }>("reminders.create", {
      title,
      notes,
      dueAt,
      fromItemId: writing.id,
    });
    if (id === undefined) return askAccess();
    knownReminders.set(id, { id, title, dueAt, recordedAt: Date.now() });
    await showReminder(writing.id, line, dueAt, id);
  } catch (err) {
    showFailure(err, "The reminder could not be added");
  } finally {
    addingLines.delete(lineKey);
  }
}

async function restoreReminder(
  noteId: string,
  line: Line,
  reminder: KnownReminder,
  wasRemoved: boolean,
): Promise<void> {
  try {
    const { ok } = await callDaemonRpc<{ readonly ok: boolean }>("reminders.restore", {
      id: reminder.id,
    });
    if (!ok) {
      tell("Apple Reminders already deleted this one");
      return;
    }
    deletedReminderIds.delete(reminder.id);
    unmarkReminderDeletedInClipboard(reminder.id);
    knownReminders.set(reminder.id, { ...reminder, recordedAt: Date.now() });
    if (wasRemoved) await showReminder(noteId, line, reminder.dueAt, reminder.id);
  } catch (err) {
    showFailure(err, "This reminder could not be brought back");
  }
}

async function dropBadgeFromNote(
  noteId: string,
  reminderId: string,
): Promise<{ readonly line: Line | undefined; readonly removed: boolean }> {
  let matchedLine: Line | undefined;
  const removed = await applyNoteUpdate(
    noteId,
    (blocks) => findReminderLineById(blocks, reminderId) !== undefined,
    (state) => {
      matchedLine = findReminderLineById(state.blocks, reminderId) ?? matchedLine;
      return dropReminderBadge(state, reminderId);
    },
  );
  return { line: matchedLine, removed };
}

/** Deletes the reminder of a line. One that is done or gone only leaves the note. */
async function removeReminder(
  writing: NoteWriting,
  asked: { readonly line: Line; readonly reminderId: string },
  reminders: NoteReminders,
): Promise<void> {
  const { line, reminderId } = asked;
  if (deletedReminderIds.has(reminderId)) {
    await dropBadgeFromNote(writing.id, reminderId);
    return;
  }
  const listed = reminders.list.find(({ id }) => id === reminderId);
  if (listed !== undefined) knownReminders.delete(reminderId);
  const reminder: KnownReminder | undefined = listed ?? readFreshKnownReminder(reminderId);
  if (reminder === undefined || reminder.completed === true) {
    recordDeletedReminder(reminderId);
    await dropBadgeFromNote(writing.id, reminderId);
    return;
  }
  if (reminders.isSampleMode === true && !reminders.isChangeAllowed) {
    tell(SAMPLE_MODE_MESSAGE);
    return;
  }
  const { title } = reminder;
  const askAccess = () =>
    offerReminderAccess(`Allow Airdust to delete “${title}” in Apple Reminders?`, {
      ...reminders,
      kind: "remove",
      isAllowed: reminders.isChangeAllowed,
      retry: () =>
        changeOnce(writing, () =>
          removeReminder(writing, asked, { ...reminders, isChangeAllowed: true }),
        ),
    });
  if (!reminders.isChangeAllowed) return askAccess();
  try {
    const { state } = await callDaemonRpc<{ readonly state: string }>("reminders.remove", {
      id: reminderId,
      title,
    });
    if (state === "needs_access") return askAccess();
    knownReminders.delete(reminderId);
    recordDeletedReminder(reminderId);
    const dropped = dropBadgeFromNote(writing.id, reminderId);
    tell("Reminder deleted", {
      action: {
        label: "Undo",
        onAction: () =>
          void dropped.then(({ line: matched, removed }) =>
            restoreReminder(writing.id, matched ?? line, reminder, removed),
          ),
      },
    });
    await dropped;
  } catch (err) {
    showFailure(err, "This reminder was not deleted");
  }
}

async function changeOnce(writing: NoteWriting, change: () => Promise<void>): Promise<void> {
  if (busyNotes.has(writing)) return;
  busyNotes.add(writing);
  try {
    await change();
  } finally {
    busyNotes.delete(writing);
  }
}

/** Reminds of the selected words tomorrow morning, or no longer when their line has a reminder. */
export function toggleReminder(writing: NoteWriting, reminders: NoteReminders): void {
  const state = writing.editor.readState();
  const existing = findSelectedReminderLine(state);
  if (existing !== undefined) {
    void changeOnce(writing, () => removeReminder(writing, existing, reminders));
    return;
  }
  const texts = listSelectedTexts(state);
  const line = texts.at(-1);
  if (line === undefined) return;
  const [title = "", ...rest] = texts.map(({ text }) => text);
  const notes = rest.length === 0 ? undefined : rest.join("\n");
  const dueAt = timeOnDay(Date.now(), { dayOffset: 1, hour: REMIND_HOUR });
  void changeOnce(writing, () => addReminder(writing, { title, notes, dueAt, line }, reminders));
}
