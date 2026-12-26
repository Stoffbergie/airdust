import { useSyncExternalStore } from "react";

import { notify, subscribe } from "./draftStorage.ts";
import type { PickedFile } from "./outgoingFiles.ts";

const sending = new Set<string>();
const uploads = new Map<string, ReadonlyArray<PickedFile>>();
const openDrafts = new Map<string, number>();
const movedDrafts = new Map<string, string>();

/** Records that a draft id moved to another box so in-flight file uploads still land there. */
export function noteMovedDraft(ids: ReadonlyArray<string | undefined>, targetKey: string): void {
  for (const id of ids) {
    if (id !== undefined && uploads.has(id)) movedDrafts.set(id, targetKey);
  }
}

/** Applies an update to a draft box, following it to its new box if it moved while in flight. */
export function applyToDraftOrMoved(
  currentKey: string,
  id: string,
  apply: (key: string) => boolean,
): void {
  if (apply(currentKey)) return;
  const movedKey = movedDrafts.get(id);
  if (movedKey !== undefined && !apply(movedKey)) movedDrafts.delete(id);
}

/** Marks a draft box as currently open on screen so Unsent hides it only while it is visible. */
export function markDraftOpen(draftKey: string): () => void {
  openDrafts.set(draftKey, (openDrafts.get(draftKey) ?? 0) + 1);
  notify();
  return () => {
    const left = (openDrafts.get(draftKey) ?? 1) - 1;
    if (left <= 0) openDrafts.delete(draftKey);
    else openDrafts.set(draftKey, left);
    notify();
  };
}

export function isDraftOpen(draftKey: string): boolean {
  return (openDrafts.get(draftKey) ?? 0) > 0;
}

/** Hands over a draft. Until that has ended it cannot be sent again, also not from another view. */
export async function sendDraft<T>(id: string, send: () => Promise<T>): Promise<T> {
  sending.add(id);
  notify();
  try {
    return await send();
  } finally {
    sending.delete(id);
    notify();
  }
}

export function isDraftSending(id: string): boolean {
  return sending.has(id);
}

/** Whether a draft is being handed over. */
export function useIsSending(id: string): boolean {
  return useSyncExternalStore(subscribe, () => sending.has(id));
}

/** The files that are still being attached to a draft, on screen or not. */
export function readUploads(id: string): ReadonlyArray<PickedFile> {
  return uploads.get(id) ?? [];
}

export function setUploads(id: string, files: ReadonlyArray<PickedFile>): void {
  if (files.length === 0) {
    uploads.delete(id);
    movedDrafts.delete(id);
  } else {
    uploads.set(id, files);
  }
  notify();
}

export function isAttaching(id: string): boolean {
  return uploads.has(id);
}

/** Whether files are still being attached to a draft (or any merged earlier draft id). */
export function useIsAttaching(ids: string | ReadonlyArray<string | undefined>): boolean {
  return useSyncExternalStore(subscribe, () =>
    Array.isArray(ids)
      ? ids.some((id) => id !== undefined && uploads.has(id))
      : uploads.has(ids as string),
  );
}
