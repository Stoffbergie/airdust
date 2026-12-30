// @effect-diagnostics cryptoRandomUUID:off
import { toast } from "@ui-sdk/react/toast";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { NoteDocument } from "@airdust/contracts";

import { showFailure } from "../notices.ts";
import { readShownList, showRowNotice } from "../rowNotices.ts";
import type { WorkspaceActionContext } from "../workspaceActions.ts";
import type { NoteSummaryView } from "../workspaceTypes.ts";
import type { NoteText } from "./noteMerge.ts";
import { runWhileHeld } from "./noteSaver.ts";
import { mailNote } from "./noteSharing.ts";
import { forgetDeleted, rememberDeleted } from "./returnedNotes.ts";

/** The note that no answer came for. Asking for a new one again gives that one, if it was made. */
let unansweredId: string | undefined;

/** Makes an empty note and opens it, and sends a note as a mail. */
export function createNoteActions(
  ctx: Pick<
    WorkspaceActionContext,
    "accounts" | "openNote" | "openCompose" | "refreshSnapshot" | "watchOpenings"
  >,
) {
  return {
    startNote: async (): Promise<void> => {
      const isStale = ctx.watchOpenings();
      const id = unansweredId ?? `note-${crypto.randomUUID()}`;
      unansweredId = id;
      try {
        await callDaemonRpc("notes.save", { id, baseRevision: 0, title: "", blocks: [] });
        unansweredId = undefined;
        await ctx.refreshSnapshot();
        if (!isStale()) ctx.openNote(id);
      } catch (error) {
        showFailure(error, "The note could not be made.");
      }
    },
    mailNote: (noteId: string, note: NoteText) =>
      mailNote(noteId, note, ctx.openCompose, ctx.accounts),
  };
}

interface NoteCopy {
  readonly id: string;
  readonly missingFiles: ReadonlyArray<string>;
}

/** Makes a note in Airdust with everything that is in an Apple note, and opens it. */
export async function editCopy(noteId: string, onOpenNote: (noteId: string) => void) {
  try {
    const { id, missingFiles } = await callDaemonRpc<NoteCopy>("notes.copy", { id: noteId });
    onOpenNote(id);
    if (missingFiles.length === 0) {
      toast("This copy is in Airdust. The one in Apple Notes stays as it is.");
      return;
    }
    toast("Some files are not on this Mac and so not in the copy", {
      description: missingFiles.join(", "),
    });
  } catch (error) {
    showFailure(error, "This note could not be copied.");
  }
}

export function flagNote(noteId: string, isFlagged: boolean): void {
  callDaemonRpc("notes.setFlag", { id: noteId, isFlagged }).catch((error: unknown) => {
    showFailure(error, "The flag could not be changed.");
  });
}

/** Reads a note to share it, or says why that cannot be done now. */
export async function readNote(
  noteId: string,
  options?: { readonly silent?: boolean },
): Promise<NoteText | undefined> {
  try {
    const note = await callDaemonRpc<NoteDocument | null>("notes.get", { id: noteId });
    if (note !== null && (note.isMissing !== true || note.blocks.length > 0)) return note;
    if (options?.silent !== true) toast("The text of this note is not on this Mac yet.");
  } catch (error) {
    if (options?.silent !== true) showFailure(error, "This note could not be read.");
  }
  return undefined;
}

/** Opens an Apple note in Apple Notes. */
export function openInNotes(noteId: string): void {
  callDaemonRpc("notes.openInNotes", { id: noteId }).catch((error: unknown) => {
    showFailure(error, "Apple Notes could not be opened.");
  });
}

async function restoreNote(
  noteId: string,
  onOpenNote: (noteId: string) => void,
  onRestored?: () => void,
): Promise<boolean> {
  try {
    await callDaemonRpc("notes.restore", { id: noteId });
    forgetDeleted(noteId);
    onRestored?.();
    onOpenNote(noteId);
    return true;
  } catch (error) {
    showFailure(error, "The note could not be brought back.");
    return false;
  }
}

/**
 * Deletes a note made in Airdust, with a way to bring it back. Text that is not saved yet would be
 * missing then, or bring the note back by itself, so it is saved first.
 */
export async function deleteNote(
  note: NoteSummaryView,
  save: () => Promise<boolean>,
  onOpenNote: (noteId: string) => void,
  onRestored?: () => void,
): Promise<boolean> {
  const noteId = note.id;
  const list = readShownList(noteId);
  if (!(await save())) {
    toast("Not deleted, because the latest text is not saved yet.");
    return false;
  }
  return runWhileHeld(noteId, async () => {
    try {
      const { deletedAt } = await callDaemonRpc<{ readonly deletedAt: number }>("notes.delete", {
        id: noteId,
      });
      if (unansweredId === noteId) unansweredId = undefined;
      rememberDeleted(noteId, deletedAt);
      showRowNotice({
        item: note,
        name: note.title.trim() || "New note",
        text: "Note deleted",
        list,
        undo: () => restoreNote(noteId, onOpenNote, onRestored),
      });
      return true;
    } catch (error) {
      showFailure(error, "The note could not be deleted.");
      return false;
    }
  });
}
