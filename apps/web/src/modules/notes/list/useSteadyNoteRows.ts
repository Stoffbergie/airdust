import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";

import type { NoteSummaryView } from "../../../workspace/workspaceTypes.ts";

type SteadyRow = Pick<NoteSummaryView, "id" | "updatedAt">;

/** Where the list was. One that got shorter has already moved up to its new end. */
function findTopBefore(list: HTMLElement, lastTop: number): number {
  const isAtEnd = list.scrollTop + list.clientHeight >= list.scrollHeight - 1;
  return isAtEnd ? Math.max(list.scrollTop, lastTop) : list.scrollTop;
}

/**
 * Keeps the notes someone looks at in place when a note arrives or moves above them. A list that is
 * at its top stays there, so what is new shows.
 */
export function useSteadyNoteRows(
  listRef: RefObject<HTMLElement | null>,
  notes: ReadonlyArray<SteadyRow>,
  rowStep: number,
): void {
  const shown = useRef(notes);
  const lastTop = useRef(0);
  useEffect(() => {
    const list = listRef.current;
    if (list === null) return undefined;
    const keepTop = () => {
      lastTop.current = list.scrollTop;
    };
    keepTop();
    list.addEventListener("scroll", keepTop, { passive: true });
    return () => list.removeEventListener("scroll", keepTop);
  }, [listRef]);
  useLayoutEffect(() => {
    const before = shown.current;
    shown.current = notes;
    const list = listRef.current;
    if (list === null || before === notes) return;
    const top = findTopBefore(list, lastTop.current);
    if (top === 0) return;
    const placeNow = (note: SteadyRow) =>
      notes.findIndex(({ id, updatedAt }) => id === note.id && updatedAt === note.updatedAt);
    const firstInView = Math.floor(top / rowStep);
    const steady = before.findIndex((note, index) => index >= firstInView && placeNow(note) !== -1);
    if (steady !== -1) list.scrollTop = top + (placeNow(before[steady]!) - steady) * rowStep;
  }, [listRef, notes, rowStep]);
}
