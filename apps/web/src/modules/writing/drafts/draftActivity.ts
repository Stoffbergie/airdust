import { useSyncExternalStore } from "react";

import type { AttachedFileItem } from "../../../workspace/workspaceTypes.ts";
import type { PickedFile } from "../../files/outgoingFiles.ts";
import { notify, subscribe } from "./draftStorage.ts";

const MAX_UNDO_DISCARDS = 20;
const MAX_REMOVED_EMAILS = 100;
const sending = new Set<string>();
const uploads = new Map<string, ReadonlyArray<PickedFile>>();
const openDrafts = new Map<string, number>();
const movedDrafts = new Map<string, string>();
const preparing = new Map<string, number>();
const discardedFiles = new Map<string, Array<AttachedFileItem>>();
const removedEmails = new Set<string>();
const pinnedOpenEmails = new Map<string, number>();

function pruneRemovedEmails(): void {
  if (removedEmails.size <= MAX_REMOVED_EMAILS) return;
  for (const candidate of removedEmails) {
    if (pinnedOpenEmails.has(candidate)) continue;
    removedEmails.delete(candidate);
    if (removedEmails.size <= MAX_REMOVED_EMAILS) return;
  }
}

/** Keeps an open compose session's draft id exempt from removed-email cache eviction. */
export function markComposeEmailOpen(id: string | undefined): () => void {
  if (id === undefined) return () => undefined;
  pinnedOpenEmails.set(id, (pinnedOpenEmails.get(id) ?? 0) + 1);
  return () => {
    const left = (pinnedOpenEmails.get(id) ?? 1) - 1;
    if (left <= 0) pinnedOpenEmails.delete(id);
    else pinnedOpenEmails.set(id, left);
    pruneRemovedEmails();
  };
}

export function noteEmailSaved(id: string, isSaved: boolean): void {
  removedEmails.delete(id);
  if (isSaved) return;
  removedEmails.add(id);
  pruneRemovedEmails();
}

export function wasEmailRemoved(id: string): boolean {
  return removedEmails.has(id);
}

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

/** Marks a draft as busy preparing attachments (e.g., downloading note files) before upload starts. */
export async function trackAttachmentWork<T>(id: string, work: () => Promise<T>): Promise<T> {
  preparing.set(id, (preparing.get(id) ?? 0) + 1);
  notify();
  try {
    return await work();
  } finally {
    const left = (preparing.get(id) ?? 1) - 1;
    if (left <= 0) preparing.delete(id);
    else preparing.set(id, left);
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

/** Whether a draft would miss something when the window closed now. */
export function isAnyDraftBusy(): boolean {
  return sending.size > 0 || uploads.size > 0 || preparing.size > 0;
}

export function isAttaching(id: string): boolean {
  return uploads.has(id) || preparing.has(id);
}

/** Whether files are still being attached to a draft (or any merged earlier draft id). */
export function useIsAttaching(ids: string | ReadonlyArray<string | undefined>): boolean {
  return useSyncExternalStore(subscribe, () =>
    Array.isArray(ids)
      ? ids.some((id) => id !== undefined && isAttaching(id))
      : isAttaching(ids as string),
  );
}

/** Keeps a discarded draft's attachments and any files that finish uploading before Undo. */
export function holdDiscardedDraft(
  id: string,
  attachments: ReadonlyArray<AttachedFileItem> = [],
): void {
  discardedFiles.delete(id);
  discardedFiles.set(id, [...attachments]);
  if (discardedFiles.size > MAX_UNDO_DISCARDS) {
    const oldest = discardedFiles.keys().next().value;
    if (oldest !== undefined) discardedFiles.delete(oldest);
  }
}

/** Drops the Undo slot once its words are gone, so late downloads stop uploading. */
export function forgetDiscardedDraft(id: string): void {
  discardedFiles.delete(id);
}

/** Reads the attachments of a discarded draft that can still be restored by Undo. */
export function readDiscardedAttachments(id: string): ReadonlyArray<AttachedFileItem> | undefined {
  return discardedFiles.get(id);
}

export function queueDiscardedFiles(id: string, files: ReadonlyArray<AttachedFileItem>): void {
  discardedFiles.get(id)?.push(...files);
}

/** Attaches any files that finished uploading while a discarded draft was waiting for Undo. */
export function withDiscardedFiles<
  T extends { readonly id: string; readonly attachments: ReadonlyArray<AttachedFileItem> },
>(email: T): T {
  const late = discardedFiles.get(email.id) ?? [];
  discardedFiles.delete(email.id);
  const known = new Set(email.attachments.map((file) => file.id));
  const extra = late.filter((file) => !known.has(file.id));
  return extra.length === 0 ? email : { ...email, attachments: [...email.attachments, ...extra] };
}
