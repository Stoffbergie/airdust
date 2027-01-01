import { useEffect } from "react";

import { tell } from "../../window/headerNotices.ts";
import type { NoteSummaryView } from "../../workspace/workspaceTypes.ts";

/** When notes were deleted in this window. */
const deletedAtById = new Map<string, number>();

export function rememberDeleted(noteId: string, deletedAt: number): void {
  deletedAtById.set(noteId, deletedAt);
}

export function forgetDeleted(noteId: string): void {
  deletedAtById.delete(noteId);
}

function tellReturned(notes: ReadonlyArray<NoteSummaryView>): void {
  for (const note of notes) {
    const deletedAt = deletedAtById.get(note.id);
    if (deletedAt === undefined || note.updatedAt <= deletedAt) continue;
    deletedAtById.delete(note.id);
    tell(`"${note.title || "New note"}" is back`, {
      description: "It was still being written in another window.",
    });
  }
}

/** Says so when a note that was deleted here is back, because another window went on writing it. */
export function useReturnedNotes(notes: ReadonlyArray<NoteSummaryView> | undefined): void {
  useEffect(() => {
    if (notes !== undefined) tellReturned(notes);
  }, [notes]);
}
