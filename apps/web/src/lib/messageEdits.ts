import { useSyncExternalStore } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { ChatBodyBlock, MessageToEdit, WrittenText } from "@airdust/contracts";

import { isSameDraftText, toDraftText } from "./draftText.ts";
import { toastRpcError } from "./workspaceActionHelpers.ts";
import type { ChatEntry } from "./workspaceTypes.ts";

/** A message that is being edited where it stands. */
export interface MessageEdit {
  readonly itemId: string;
  /** The text as Teams or Slack had it when the box opened. */
  readonly original: WrittenText;
  /** What the message answers, which stays as it is. */
  readonly answered: ReadonlyArray<ChatBodyBlock>;
  readonly written: WrittenText;
}

/** The edit in each conversation and thread, by the key of its message box. */
const edits = new Map<string, MessageEdit>();
const listeners = new Set<() => void>();
/** The message that is being read to edit it, in each conversation and thread. */
const openingIds = new Map<string, string>();
/** Puts the keyboard in the box of the edit that is on the screen. */
const focusByBox = new Map<string, () => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function setEdit(boxKey: string, edit: MessageEdit | undefined): void {
  if (edit === undefined) edits.delete(boxKey);
  else edits.set(boxKey, edit);
  for (const listener of listeners) listener();
}

/** Lets an edit on the screen be found again, and returns what ends that. */
export function noteShownEdit(boxKey: string, focus: () => void): () => void {
  focusByBox.set(boxKey, focus);
  return () => {
    if (focusByBox.get(boxKey) === focus) focusByBox.delete(boxKey);
  };
}

export function hasChanges({ original, written }: MessageEdit): boolean {
  return !isSameDraftText(toDraftText(written), toDraftText(original));
}

/** Goes to the edit that is open, when something was changed in it. */
function goToChangedEdit(boxKey: string): boolean {
  const edit = edits.get(boxKey);
  const focus = focusByBox.get(boxKey);
  if (edit === undefined || focus === undefined || !hasChanges(edit)) return false;
  focus();
  return true;
}

/** Opens a message for editing once Teams or Slack said what is in it, or says why it cannot. */
export async function startEdit(boxKey: string, itemId: string): Promise<void> {
  if (goToChangedEdit(boxKey) || openingIds.get(boxKey) === itemId) return;
  openingIds.set(boxKey, itemId);
  try {
    const { written, answered } = await callDaemonRpc<MessageToEdit>("chat.openForEditing", {
      itemId,
    });
    if (openingIds.get(boxKey) !== itemId || goToChangedEdit(boxKey)) return;
    setEdit(boxKey, { itemId, original: written, written, answered });
  } catch (err) {
    toastRpcError(err, "The message could not be opened.");
  } finally {
    if (openingIds.get(boxKey) === itemId) openingIds.delete(boxKey);
  }
}

/** Opens the last message of the person, when there is one. */
export function startLastEdit(boxKey: string, messages: ReadonlyArray<ChatEntry>): void {
  const last = messages.findLast(
    (msg) => msg.isSelf && msg.isDeleted !== true && msg.delivery === undefined,
  );
  if (last !== undefined) void startEdit(boxKey, last.id);
}

export function changeEdit(boxKey: string, written: WrittenText): void {
  const edit = edits.get(boxKey);
  if (edit !== undefined) setEdit(boxKey, { ...edit, written });
}

export function endEdit(boxKey: string): void {
  setEdit(boxKey, undefined);
}

/** Closes an edit that was saved out of sight, unless more was written since. */
export function endSavedEdit(boxKey: string, saved: WrittenText): void {
  if (edits.get(boxKey)?.written === saved) endEdit(boxKey);
}

/** The edit of one message, or nothing while it is only shown. */
export function useMessageEdit(
  boxKey: string | undefined,
  itemId: string,
): MessageEdit | undefined {
  return useSyncExternalStore(subscribe, () => {
    const edit = edits.get(boxKey ?? "");
    return edit?.itemId === itemId ? edit : undefined;
  });
}

export function useHasEdit(boxKey: string): boolean {
  return useSyncExternalStore(subscribe, () => edits.has(boxKey));
}
