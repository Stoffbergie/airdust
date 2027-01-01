// @effect-diagnostics cryptoRandomUUID:off
import type { NoteDocument } from "@airdust/contracts";

import { listSavedKeys, parseSaved, readRaw, writeRaw } from "../writing/drafts/draftStorage.ts";
import type { NoteText } from "./editor/noteMerge.ts";

const PREFIX = "note:";
const LOCK_PREFIX = "airdust-notes-";
const windowId = crypto.randomUUID();

/** Text the daemon does not have yet, with the version it was based on. */
export interface UnsavedNote {
  readonly base: NoteDocument;
  readonly text: NoteText;
  /** The saves that were sent since, which may have arrived although no answer came. */
  readonly sentIds: ReadonlyArray<string>;
}

/** Holds a lock for as long as this window lives, so others can tell what it left behind. */
void globalThis.navigator?.locks?.request(
  LOCK_PREFIX + windowId,
  () => new Promise<never>(() => undefined),
);

function keyFor(noteId: string): string {
  return `${PREFIX}${noteId}:${windowId}`;
}

/** Keeps text in the window's own storage, for a crash or a daemon that does not answer. */
export function keepUnsavedNote(note: UnsavedNote): void {
  writeRaw(keyFor(note.base.id), JSON.stringify(note));
}

export function forgetUnsavedNote(noteId: string): void {
  writeRaw(keyFor(noteId), "");
}

/** What this window will take over once the window that wrote it is gone. */
const watchedKeys = new Set<string>();

async function takeWhenGone(
  key: string,
  take: (note: UnsavedNote, remember: (next: UnsavedNote) => void) => Promise<void>,
): Promise<void> {
  watchedKeys.add(key);
  try {
    await navigator.locks.request(LOCK_PREFIX + (key.split(":")[2] ?? ""), async () => {
      const note = parseSaved<UnsavedNote | null>(readRaw(key), null);
      const remember = (next: UnsavedNote) => writeRaw(key, JSON.stringify(next));
      if (note !== null) await take(note, remember);
      writeRaw(key, "");
    });
  } finally {
    watchedKeys.delete(key);
  }
}

/**
 * Hands over what other windows could not save, once each of them is gone. The lock of a window
 * that is still open is only given when it closes.
 */
export async function takeAbandonedNotes(
  take: (note: UnsavedNote, remember: (next: UnsavedNote) => void) => Promise<void>,
): Promise<void> {
  const keys = listSavedKeys(PREFIX).filter(
    (key) => !key.endsWith(windowId) && !watchedKeys.has(key),
  );
  await Promise.all(keys.map((key) => takeWhenGone(key, take)));
}
