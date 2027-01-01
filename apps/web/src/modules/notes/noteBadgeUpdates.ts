import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { NoteBlock, NoteDocument } from "@airdust/contracts";

import { NoteWriting } from "./editor/noteWriting.ts";
import { createNoteId, type NoteState, openState, withoutLastLines } from "./noteState.ts";

const CLOSED_SAVE_RETRIES = 3;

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
export async function applyNoteUpdate(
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
