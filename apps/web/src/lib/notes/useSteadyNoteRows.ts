import { type RefObject, useLayoutEffect, useRef } from "react";

import type { NoteSummaryView } from "../workspaceTypes.ts";

/**
 * Keeps the notes someone looks at in place when a note arrives or moves above them. A list that is
 * at its top stays there, so what is new shows.
 */
export function useSteadyNoteRows(
  listRef: RefObject<HTMLElement | null>,
  notes: ReadonlyArray<NoteSummaryView>,
  rowStep: number,
): void {
  const shown = useRef(notes);
  useLayoutEffect(() => {
    const before = shown.current;
    shown.current = notes;
    const list = listRef.current;
    if (list === null || before === notes || list.scrollTop === 0) return;
    const placeNow = (note: NoteSummaryView) =>
      notes.findIndex(({ id, updatedAt }) => id === note.id && updatedAt === note.updatedAt);
    const firstInView = Math.floor(list.scrollTop / rowStep);
    const steady = before.findIndex((note, index) => index >= firstInView && placeNow(note) !== -1);
    if (steady !== -1) list.scrollTop += (placeNow(before[steady]!) - steady) * rowStep;
  }, [listRef, notes, rowStep]);
}
