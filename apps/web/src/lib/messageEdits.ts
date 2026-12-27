import { useSyncExternalStore } from "react";

import { callDaemonRpc, callDaemonRpcAtRevision } from "@airdust/client-runtime/daemonClient";
import type { ChatBodyBlock, MessageToEdit, WrittenText } from "@airdust/contracts";

import { hasWords, isSameDraftText, toDraftText } from "./draftText.ts";
import { leaveEmptyBox } from "./textBoxFocus.ts";
import { toastRpcError } from "./workspaceActionHelpers.ts";
import type { ChatEntry } from "./workspaceTypes.ts";

/** A message that is being edited where it stands. */
export interface MessageEdit {
  /** The message box of the conversation or thread it is edited in. */
  readonly boxKey: string;
  readonly itemId: string;
  /** The text as Teams or Slack had it when the box opened. */
  readonly original: WrittenText;
  /** What the message answers, which stays as it is. */
  readonly answered: ReadonlyArray<ChatBodyBlock>;
  readonly written: WrittenText;
  /** From when it is saved until the conversation shows the new text. Nothing changes meanwhile. */
  readonly isSaving: boolean;
  /** Why it was not saved. */
  readonly problem?: string | undefined;
}

type EditKey = Pick<MessageEdit, "boxKey" | "itemId">;

const NOT_CHANGED = "The message was not changed.";

const edits = new Map<string, MessageEdit>();
const listeners = new Set<() => void>();
/** The message asked for last in each box, for as long as Teams or Slack is reading it. */
const asked = new Map<string, { readonly itemId: string }>();
/** Puts the keyboard in each edit that is on the screen. */
const focusShown = new Map<string, () => void>();
/** The saved edits, by the store revision that has their new text. */
const savedAt = new Map<string, number>();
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

/** Lets an edit on the screen be found again, and returns what ends that. */
export function noteShownEdit(edit: EditKey, focus: () => void): () => void {
  const key = toKey(edit);
  focusShown.set(key, focus);
  return () => {
    if (focusShown.get(key) === focus) focusShown.delete(key);
  };
}

function hasChanges({ original, written }: MessageEdit): boolean {
  return !isSameDraftText(toDraftText(written), toDraftText(original));
}

function listShownEdits(boxKey: string): ReadonlyArray<MessageEdit> {
  return [...edits.values()].filter(
    (edit) => edit.boxKey === boxKey && focusShown.has(toKey(edit)),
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
    focusShown.get(toKey(kept))?.();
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
    const { written, answered } = text;
    setEdit({ boxKey, itemId, original: written, written, answered, isSaving: false });
  } catch (err) {
    if (isWanted()) toastRpcError(err, "The message could not be opened.");
  } finally {
    if (isWanted()) asked.delete(boxKey);
  }
}

/** Opens the last message of the person, when there is one. */
export function startLastEdit(boxKey: string, messages: ReadonlyArray<ChatEntry>): void {
  const last = messages.findLast(
    (msg) => msg.isSelf && msg.isDeleted !== true && msg.delivery === undefined,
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
    if (revision <= shownRevision || !focusShown.has(toKey(edit))) endEdit(edit);
    else savedAt.set(toKey(edit), revision);
  } catch (err) {
    const problem = err instanceof Error ? err.message : NOT_CHANGED;
    setEdit({ ...edit, isSaving: false, problem });
    if (!focusShown.has(toKey(edit))) toastRpcError(err, NOT_CHANGED);
  }
}

/** Closes the saved edits whose new text is in the conversation that is shown now. */
export function noteShownRevision(revision: number): void {
  shownRevision = revision;
  for (const [key, savedRevision] of savedAt) {
    if (savedRevision > revision) continue;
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

/** How many messages of a conversation or thread are being edited. */
export function useEditCount(boxKey: string): number {
  return useSyncExternalStore(
    subscribe,
    () => [...edits.values()].filter((edit) => edit.boxKey === boxKey).length,
  );
}
