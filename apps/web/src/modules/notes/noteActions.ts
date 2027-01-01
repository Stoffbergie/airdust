// @effect-diagnostics cryptoRandomUUID:off
import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { NoteDocument } from "@airdust/contracts";

import { tell } from "../../window/headerNotices.ts";
import { showFailure } from "../../window/notices.ts";
import { readShownList, showRowNotice } from "../../window/rowNotices.ts";
import type { WorkspaceActionContext } from "../../workspace/workspaceActions.ts";
import type { NoteSummaryView } from "../../workspace/workspaceTypes.ts";
import type { NoteText } from "./editor/noteMerge.ts";
import { runWhileHeld } from "./noteSaver.ts";
import { forgetDeleted, rememberDeleted } from "./returnedNotes.ts";
import { mailNote } from "./share/noteSharing.ts";

/** The note that no answer came for. Asking for a new one again gives that one, if it was made. */
let unanswered: { readonly id: string; readonly parentId: string | undefined } | undefined;

/** Makes an empty note and opens it, and sends a note as a mail. */
export function createNoteActions(
  ctx: Pick<
    WorkspaceActionContext,
    "accounts" | "openNote" | "openCompose" | "refreshSnapshot" | "watchOpenings"
  >,
) {
  return {
    startNote: async (parentId?: string): Promise<void> => {
      const isStale = ctx.watchOpenings();
      const isAskedAgain = unanswered !== undefined && unanswered.parentId === parentId;
      const note = isAskedAgain ? unanswered! : { id: `note-${crypto.randomUUID()}`, parentId };
      const { id } = note;
      unanswered = note;
      try {
        await callDaemonRpc("notes.save", {
          id,
          baseRevision: 0,
          title: "",
          blocks: [],
          parentId,
        });
        unanswered = undefined;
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
      tell("This copy is in Airdust. The one in Apple Notes stays as it is.");
      return;
    }
    tell("Some files are not on this Mac and so not in the copy", {
      description: missingFiles.join(", "),
    });
  } catch (error) {
    showFailure(error, "This note could not be copied.");
  }
}

/** Puts a page inside another one, or at the top when no parent is given. */
export function movePage(noteId: string, parentId: string | undefined): void {
  callDaemonRpc("notes.move", { id: noteId, parentId }).catch((error: unknown) => {
    showFailure(error, "The page could not be moved.");
  });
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
    if (options?.silent !== true) tell("The text of this note is not on this Mac yet.");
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

function describeDeletion(insideCount: number): string {
  if (insideCount === 0) return "Note deleted";
  return insideCount === 1 ? "Deleted with 1 page" : `Deleted with ${String(insideCount)} pages`;
}

/**
 * Deletes a note made in Airdust, with a way to bring it back. Text that is not saved yet would be
 * missing then, or bring the note back by itself, so it is saved first.
 */
export async function deleteNote(
  note: NoteSummaryView & { readonly insideCount: number },
  save: () => Promise<boolean>,
  onOpenNote: (noteId: string) => void,
  onRestored?: () => void,
): Promise<boolean> {
  const noteId = note.id;
  const list = readShownList(noteId);
  if (!(await save())) {
    tell("Not deleted, because the latest text is not saved yet.");
    return false;
  }
  return runWhileHeld(noteId, async () => {
    try {
      const { deletedAt } = await callDaemonRpc<{ readonly deletedAt: number }>("notes.delete", {
        id: noteId,
      });
      if (unanswered?.id === noteId) unanswered = undefined;
      rememberDeleted(noteId, deletedAt);
      showRowNotice({
        item: note,
        name: note.title.trim() || "New note",
        text: describeDeletion(note.insideCount),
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
