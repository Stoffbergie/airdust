import { Listbox } from "@ui-sdk/react/listbox";
import { useCallback, useMemo, useRef, useState } from "react";

import { useKeptScroll } from "../../../ui/behaviour/useKeptScroll.ts";
import { useRowsInView } from "../../../ui/behaviour/useRowsInView.ts";
import { HoverGlide } from "../../../ui/hover-glide.tsx";
import { WindowedRows } from "../../../ui/windowed-rows.tsx";
import type { RowNotice } from "../../../window/rowNotices.ts";
import { useSingleKeyShortcuts } from "../../../window/useSingleKeyShortcuts.ts";
import { NoteListRow } from "./NoteListRow.tsx";
import { NoteNoticeRow } from "./NoteNoticeRow.tsx";
import type { PageRow } from "./pageTree.ts";
import { TAKE_OUT_ID, usePageDragging } from "./usePageDragging.ts";
import { useSteadyNoteRows } from "./useSteadyNoteRows.ts";

const LIST_PADDING = 4;
const NOTE_ROW_HEIGHT = 30;
const ROW_GAP = 1;

type ListLine =
  | PageRow
  | { readonly id: string; readonly updatedAt: number; readonly label: string };

/** Puts a name above the pages and one above the notes of Apple Notes, when there are both. */
function addLabels(rows: ReadonlyArray<PageRow>): ReadonlyArray<ListLine> {
  if (rows[0]?.group === rows.at(-1)?.group) return rows;
  return rows.flatMap((row, index): ReadonlyArray<ListLine> =>
    row.group === rows[index - 1]?.group
      ? [row]
      : [{ id: row.group, updatedAt: 0, label: row.group }, row],
  );
}

interface NoteListProps {
  readonly notes: ReadonlyArray<PageRow>;
  /** The notes, and the ones just deleted still in their place. */
  readonly rows: ReadonlyArray<PageRow>;
  readonly noticeById: ReadonlyMap<string, RowNotice>;
  readonly openNoteId: string | undefined;
  readonly shortcutsDisabled: boolean;
  readonly onOpenNote: (noteId: string) => void;
}

/** Every page with the ones inside it below it, and the notes of Apple Notes. */
export function NoteList(props: NoteListProps) {
  const { notes, rows, noticeById, openNoteId, shortcutsDisabled, onOpenNote } = props;
  const listRef = useRef<HTMLDivElement>(null);
  const lines = useMemo(() => addLabels(rows), [rows]);
  const keepScroll = useKeptScroll("notes", (noteId) => {
    const index = lines.findIndex((line) => line.id === noteId);
    return index === -1 ? undefined : LIST_PADDING + index * (NOTE_ROW_HEIGHT + ROW_GAP);
  });
  const attachList = useCallback(
    (element: HTMLDivElement | null) => {
      listRef.current = element;
      return keepScroll(element);
    },
    [keepScroll],
  );
  useSteadyNoteRows(listRef, lines, NOTE_ROW_HEIGHT + ROW_GAP);
  const inView = useRowsInView(listRef);
  const { dragged, overId, handlers } = usePageDragging(notes);
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const items = useMemo(
    () => notes.map(({ id, title }) => ({ value: id, label: title || "New note" })),
    [notes],
  );
  const indexById = useMemo(() => new Map(notes.map(({ id }, index) => [id, index])), [notes]);
  const openIndex = notes.findIndex((note) => note.id === openNoteId);
  const next = notes[openIndex + 1];
  const previous = notes[openIndex - 1];
  const openNext = next === undefined ? undefined : () => onOpenNote(next.id);
  const openPrevious = previous === undefined ? undefined : () => onOpenNote(previous.id);
  useSingleKeyShortcuts(!shortcutsDisabled, {
    j: openNext,
    k: openPrevious,
    arrowdown: openNext,
    arrowup: openPrevious,
  });
  return (
    <div {...handlers} className="flex min-h-0 flex-1 flex-col">
      <Listbox
        ref={attachList}
        aria-label="Notes"
        activation="automatic"
        items={items}
        value={openNoteId ?? null}
        onValueChange={(id) => {
          if (id !== null) onOpenNote(id);
        }}
        onHighlight={setFocusedId}
        className="relative isolate flex-1 overflow-y-auto px-2 py-1 outline-none select-none [overflow-anchor:none]"
      >
        <HoverGlide rows=".airdust-row" className="rounded-[7px] bg-surface-hover" />
        <WindowedRows
          count={lines.length}
          rowHeight={NOTE_ROW_HEIGHT}
          rowGap={ROW_GAP}
          top={LIST_PADDING}
          inView={inView}
          kept={[
            lines.findIndex(({ id }) => id === openNoteId),
            lines.findIndex(({ id }) => id === focusedId),
            lines.findIndex(({ id }) => id === dragged?.id),
          ]}
        >
          {(index) => {
            const note = lines[index]!;
            if ("label" in note) {
              return (
                <div
                  key={note.id}
                  className="flex h-[30px] shrink-0 items-end px-2 pb-[5px] text-[11.5px] leading-4 font-medium text-ink-muted"
                >
                  {note.label}
                </div>
              );
            }
            const notice = noticeById.get(note.id);
            if (notice !== undefined) return <NoteNoticeRow key={note.id} notice={notice} />;
            return (
              <NoteListRow
                key={note.id}
                note={note}
                index={indexById.get(note.id) ?? index}
                isDropTarget={overId === note.id}
              />
            );
          }}
        </WindowedRows>
      </Listbox>
      {dragged?.parent !== undefined && (
        <div
          data-row-id={TAKE_OUT_ID}
          className={`m-2 shrink-0 truncate rounded-[9px] px-3 py-2.5 text-[13px] text-ink ${
            overId === TAKE_OUT_ID ? "bg-soft-strong" : "bg-soft"
          }`}
        >
          Take out of {dragged.parent.title || "New note"}
        </div>
      )}
    </div>
  );
}
