import { useSyncExternalStore } from "react";

import { notify, subscribe } from "./draftStorage.ts";
import type { PickedFile } from "./outgoingFiles.ts";

const sending = new Set<string>();
const uploads = new Map<string, ReadonlyArray<PickedFile>>();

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
  if (files.length === 0) uploads.delete(id);
  else uploads.set(id, files);
  notify();
}

export function isAttaching(id: string): boolean {
  return uploads.has(id);
}

/** Whether files are still being attached to a draft. */
export function useIsAttaching(id: string): boolean {
  return useSyncExternalStore(subscribe, () => uploads.has(id));
}
