// @effect-diagnostics globalDate:off
import { toast } from "@ui-sdk/react/toast";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { NoteBlock, NoteDocument } from "@airdust/contracts";
import { formatClock, timeOnDay } from "@airdust/shared/inboxTime";

import { nameDay } from "../meetingAsk.ts";
import { offerReminderAccess } from "../reminderAccess.ts";
import { toastRpcError } from "../workspaceActionHelpers.ts";
import type { ReminderSummaryView } from "../workspaceTypes.ts";
import {
  markReminderDeletedInClipboard,
  unmarkReminderDeletedInClipboard,
} from "./noteClipboard.ts";
import {
  appendReminderBadge,
  dropReminderBadge,
  findReminderLineById,
  findSelectedReminderLine,
  hasReminderOnLine,
  listSelectedTexts,
} from "./noteFormatting.ts";
import {
  createNoteId,
  type NotePoint,
  type NoteState,
  openState,
  withoutLastLines,
} from "./noteState.ts";
import { NoteWriting } from "./noteWriting.ts";

const REMIND_HOUR = 9;
const SAMPLE_MODE_MESSAGE = "Sample mode cannot change Apple Reminders.";
const KNOWN_REMINDER_TTL_MS = 10_000;
const CLOSED_SAVE_RETRIES = 3;

/** What a note needs to put something in Apple Reminders. */
export interface NoteReminders {
  readonly list: ReadonlyArray<ReminderSummaryView>;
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

function readFreshKnownReminder(reminderId: string): KnownReminder | undefined {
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

async function saveClosedNoteUpdate(
  noteId: string,
  hasTarget: (blocks: ReadonlyArray<NoteBlock>) => boolean,
  change: (state: NoteState) => NoteState,
): Promise<boolean> {
  let current = await callDaemonRpc<NoteDocument | null>("notes.get", { id: noteId }).catch(
    () => null,
  );
  for (let attempt = 0; attempt < CLOSED_SAVE_RETRIES && current !== null; attempt += 1) {
    if (!hasTarget(current.blocks)) return false;
    const next = change(openState(current.blocks));
    const saved = await callDaemonRpc<{ readonly conflict?: NoteDocument }>("notes.save", {
      id: noteId,
      baseRevision: current.revision ?? 0,
      saveId: createNoteId(),
      title: current.title,
      blocks: withoutLastLines(next.blocks),
    }).catch(() => undefined);
    if (saved === undefined) return false;
    if (saved.conflict === undefined) return true;
    current = saved.conflict;
  }
  return false;
}

/**
 * Applies a badge change to an open editor after IME composition, or persists it with retries if
 * closed.
 */
async function applyNoteUpdate(
  noteId: string,
  hasTarget: (blocks: ReadonlyArray<NoteBlock>) => boolean,
  change: (state: NoteState) => NoteState,
): Promise<boolean> {
  const open = NoteWriting.findOpen(noteId);
  if (open !== undefined && !open.isClosed) {
    if (!hasTarget(open.text.blocks)) return false;
    const applied = await new Promise<boolean>((resolve) => {
      open.editor.afterComposing(() => {
        if (open.isClosed || !hasTarget(open.text.blocks)) {
          resolve(false);
          return;
        }
        open.editor.edit(change);
        resolve(true);
      });
    });
    if (applied) return true;
    if (!open.isClosed) return false;
    await open.save();
  }
  return saveClosedNoteUpdate(noteId, hasTarget, change);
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
    (state) => appendReminderBadge(state, line, text, reminderId),
  );
  if (!updated) toast(`Reminder set for ${text}`);
}

async function addReminder(
  writing: NoteWriting,
  asked: AskedReminder,
  reminders: NoteReminders,
): Promise<void> {
  const { title, notes, dueAt, line } = asked;
  if (reminders.isSampleMode === true && !reminders.isChangeAllowed) {
    toast(SAMPLE_MODE_MESSAGE);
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
  try {
    if (!(await writing.save())) {
      toast("Save this note before setting a reminder.");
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
    toastRpcError(err, "The reminder could not be added");
  }
}

async function restoreReminder(noteId: string, line: Line, reminder: KnownReminder): Promise<void> {
  try {
    const { ok } = await callDaemonRpc<{ readonly ok: boolean }>("reminders.restore", {
      id: reminder.id,
    });
    if (!ok) {
      toast("Apple Reminders already deleted this one");
      return;
    }
    deletedReminderIds.delete(reminder.id);
    unmarkReminderDeletedInClipboard(reminder.id);
    knownReminders.set(reminder.id, { ...reminder, recordedAt: Date.now() });
    await showReminder(noteId, line, reminder.dueAt, reminder.id);
  } catch (err) {
    toastRpcError(err, "This reminder could not be brought back");
  }
}

async function dropBadgeFromNote(noteId: string, reminderId: string): Promise<Line | undefined> {
  let matchedLine: Line | undefined;
  await applyNoteUpdate(
    noteId,
    (blocks) => findReminderLineById(blocks, reminderId) !== undefined,
    (state) => {
      matchedLine = findReminderLineById(state.blocks, reminderId) ?? matchedLine;
      return dropReminderBadge(state, reminderId);
    },
  );
  return matchedLine;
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
    toast(SAMPLE_MODE_MESSAGE);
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
    const restoreLine = (await dropBadgeFromNote(writing.id, reminderId)) ?? line;
    toast("Reminder deleted", {
      action: {
        label: "Undo",
        onAction: () => void restoreReminder(writing.id, restoreLine, reminder),
      },
    });
  } catch (err) {
    toastRpcError(err, "This reminder was not deleted");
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
