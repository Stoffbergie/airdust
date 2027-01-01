import { useSyncExternalStore } from "react";

import { callDaemonRpc, callDaemonRpcAtRevision } from "@airdust/client-runtime/daemonClient";
import type { MessageToEdit, WrittenText } from "@airdust/contracts";

import {
  describeFailure,
  type FailureNotice,
  showFailure,
  showFailureNotice,
} from "../../../window/notices.ts";
import type { ChatEntry } from "../../../workspace/workspaceTypes.ts";
import { hasWords, isSameDraftText, toDraftText } from "../../writing/drafts/draftText.ts";
import { leaveEmptyBox } from "../../writing/editor/textBoxFocus.ts";
import { isBeingDeleted } from "./messageDeletions.ts";

/** A message that is being edited where it stands. */
export interface MessageEdit {
  /** The message box of the conversation or thread it is edited in. */
  readonly boxKey: string;
  readonly itemId: string;
  /** The text as Teams or Slack had it when the box opened. */
  readonly original: WrittenText;
  readonly written: WrittenText;
  /** How many blocks at the start of the message stay above the box. */
  readonly answeredCount: number;
  /** From when it is saved until the conversation shows the new text. Nothing changes meanwhile. */
  readonly isSaving: boolean;
  /** Why it was not saved. */
  readonly problem?: FailureNotice | undefined;
}

type EditKey = Pick<MessageEdit, "boxKey" | "itemId">;

const NOT_CHANGED = "The message was not changed.";

const edits = new Map<string, MessageEdit>();
const listeners = new Set<() => void>();
/** The message asked for last in each box, for as long as Teams or Slack is reading it. */
const asked = new Map<string, { readonly itemId: string }>();
/** The box of each edit that is on the screen, or under another pane. */
const shownBoxes = new Map<string, HTMLElement>();
/** The saved edits, by the store revision that has their new text and when that was known. */
const savedAt = new Map<string, { readonly revision: number; readonly atMs: number }>();
let shownRevision = -1;

function toKey({ boxKey, itemId }: EditKey): string {
  return `${boxKey} ${itemId}`;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function tellListeners(): void {
  for (const listener of listeners) listener();
}

function setEdit(edit: MessageEdit): void {
  edits.set(toKey(edit), edit);
  tellListeners();
}

export function endEdit(edit: EditKey): void {
  savedAt.delete(toKey(edit));
  if (edits.delete(toKey(edit))) tellListeners();
}

/** Takes the edits of a thread along to the one that its messages are in now. */
export function moveEdits(fromBoxKey: string, toBoxKey: string): void {
  for (const edit of edits.values()) {
    if (edit.boxKey !== fromBoxKey || edit.isSaving) continue;
    edits.delete(toKey(edit));
    setEdit({ ...edit, boxKey: toBoxKey });
  }
}

/** Lets an edit on the screen be found again, and returns what ends that. */
export function noteShownEdit(edit: EditKey, box: HTMLElement): () => void {
  const key = toKey(edit);
  shownBoxes.set(key, box);
  return () => {
    if (shownBoxes.get(key) === box) shownBoxes.delete(key);
  };
}

function isVisible(edit: EditKey): boolean {
  const box = shownBoxes.get(toKey(edit));
  return box !== undefined && getComputedStyle(box).visibility !== "hidden";
}

function hasChanges({ original, written }: MessageEdit): boolean {
  return !isSameDraftText(toDraftText(written), toDraftText(original));
}

function listShownEdits(boxKey: string): ReadonlyArray<MessageEdit> {
  return [...edits.values()].filter(
    (edit) => edit.boxKey === boxKey && shownBoxes.has(toKey(edit)),
  );
}

/** Finds what stands in the way of an edit: the same one, or one that would lose something. */
function findEditToKeep(boxKey: string, itemId: string): MessageEdit | undefined {
  return (
    edits.get(toKey({ boxKey, itemId })) ??
    listShownEdits(boxKey).find((edit) => edit.isSaving || hasChanges(edit))
  );
}

/** Opens a message for editing once Teams or Slack said what is in it, or says why it cannot. */
export async function startEdit(boxKey: string, itemId: string): Promise<void> {
  const kept = findEditToKeep(boxKey, itemId);
  if (kept !== undefined) {
    asked.delete(boxKey);
    shownBoxes.get(toKey(kept))?.focus();
    return;
  }
  if (asked.get(boxKey)?.itemId === itemId) return;
  const question = { itemId };
  const askedFrom = document.activeElement;
  asked.set(boxKey, question);
  const isWanted = () => asked.get(boxKey) === question;
  try {
    const text = await callDaemonRpc<MessageToEdit>("chat.openForEditing", { itemId });
    if (!isWanted() || findEditToKeep(boxKey, itemId) !== undefined) return;
    leaveEmptyBox(askedFrom);
    for (const shown of listShownEdits(boxKey)) edits.delete(toKey(shown));
    const { written, answeredCount } = text;
    setEdit({ boxKey, itemId, original: written, written, answeredCount, isSaving: false });
  } catch (err) {
    if (isWanted()) showFailure(err, "The message could not be opened.");
  } finally {
    if (isWanted()) asked.delete(boxKey);
  }
}

/** Opens the last message of the person, when there is one. */
export function startLastEdit(boxKey: string, messages: ReadonlyArray<ChatEntry>): void {
  const last = messages.findLast(
    (msg) =>
      msg.isSelf && msg.isDeleted !== true && msg.delivery === undefined && !isBeingDeleted(msg.id),
  );
  if (last !== undefined) void startEdit(boxKey, last.id);
}

export function changeEdit(edit: MessageEdit, written: WrittenText): void {
  const latest = edits.get(toKey(edit));
  if (latest !== undefined && !latest.isSaving) setEdit({ ...latest, written });
}

/** Saves an edit. A refusal stays with it, and is also said when the edit is not on the screen. */
export async function saveEdit(edit: MessageEdit): Promise<void> {
  const { itemId, original, written } = edit;
  if (edit.isSaving || !hasWords(written)) return;
  if (!hasChanges(edit)) {
    endEdit(edit);
    return;
  }
  setEdit({ ...edit, isSaving: true, problem: undefined });
  try {
    const params = { itemId, original, written };
    const { revision } = await callDaemonRpcAtRevision("chat.editMessage", params);
    if (revision <= shownRevision || !shownBoxes.has(toKey(edit))) endEdit(edit);
    else savedAt.set(toKey(edit), { revision, atMs: performance.now() });
  } catch (err) {
    const problem = describeFailure(err, NOT_CHANGED);
    setEdit({ ...edit, isSaving: false, problem });
    if (!isVisible(edit)) showFailureNotice(problem);
  }
}

/**
 * Closes the saved edits whose new text is in the conversation that is shown now. The daemon counts
 * from the start again after a restart, but what was asked for after a save always has its text.
 */
export function noteShownRevision(revision: number, askedAtMs: number): void {
  shownRevision = revision;
  for (const [key, saved] of savedAt) {
    if (saved.revision > revision && saved.atMs > askedAtMs) continue;
    savedAt.delete(key);
    edits.delete(key);
  }
  tellListeners();
}

/** The edit of one message, or nothing while it is only shown. */
export function useMessageEdit(
  boxKey: string | undefined,
  itemId: string,
): MessageEdit | undefined {
  return useSyncExternalStore(subscribe, () =>
    boxKey === undefined ? undefined : edits.get(toKey({ boxKey, itemId })),
  );
}

/** An edit that is not saved, when its message was deleted or is not among those shown. */
export function useStrandedEdit(
  boxKey: string,
  messages: ReadonlyArray<ChatEntry>,
): MessageEdit | undefined {
  const isShown = ({ itemId }: MessageEdit) =>
    messages.some(({ id, isDeleted }) => id === itemId && isDeleted !== true);
  return useSyncExternalStore(subscribe, () =>
    messages.length === 0
      ? undefined
      : [...edits.values()].find(
          (edit) => edit.boxKey === boxKey && !edit.isSaving && !isShown(edit) && hasChanges(edit),
        ),
  );
}

/** How many messages of a conversation or thread are being edited. */
export function useEditCount(boxKey: string): number {
  return useSyncExternalStore(
    subscribe,
    () => [...edits.values()].filter((edit) => edit.boxKey === boxKey).length,
  );
}
