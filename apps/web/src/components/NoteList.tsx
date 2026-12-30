import { Listbox } from "@ui-sdk/react/listbox";
import { useCallback, useMemo, useRef, useState } from "react";

import { useSteadyNoteRows } from "../lib/notes/useSteadyNoteRows.ts";
import type { RowNotice } from "../lib/rowNotices.ts";
import { useKeptScroll } from "../lib/useKeptScroll.ts";
import { useRowsInView } from "../lib/useRowsInView.ts";
import { useSingleKeyShortcuts } from "../lib/useSingleKeyShortcuts.ts";
import type { NoteSummaryView } from "../lib/workspaceTypes.ts";
import { NoteListRow } from "./NoteListRow.tsx";
import { PlainNoticeRow } from "./PlainNoticeRow.tsx";
import { HoverGlide } from "./ui/hover-glide.tsx";
import { ROW_GAP, WindowedRows } from "./ui/windowed-rows.tsx";

const LIST_PADDING = 4;
const NOTE_ROW_HEIGHT = 55;

interface NoteListProps {
  readonly notes: ReadonlyArray<NoteSummaryView>;
  /** The notes, and the ones just deleted still in their place. */
  readonly rows: ReadonlyArray<NoteSummaryView>;
  readonly noticeById: ReadonlyMap<string, RowNotice>;
  readonly openNoteId: string | undefined;
  readonly shortcutsDisabled: boolean;
  readonly onOpenNote: (noteId: string) => void;
}

/** Every note, the one that changed last on top. */
export function NoteList(props: NoteListProps) {
  const { notes, rows, noticeById, openNoteId, shortcutsDisabled, onOpenNote } = props;
  const listRef = useRef<HTMLDivElement>(null);
  const keepScroll = useKeptScroll("notes", (noteId) => {
    const index = rows.findIndex((note) => note.id === noteId);
    return index === -1 ? undefined : LIST_PADDING + index * (NOTE_ROW_HEIGHT + ROW_GAP);
  });
  const attachList = useCallback(
    (element: HTMLDivElement | null) => {
      listRef.current = element;
      return keepScroll(element);
    },
    [keepScroll],
  );
  useSteadyNoteRows(listRef, rows, NOTE_ROW_HEIGHT + ROW_GAP);
  const inView = useRowsInView(listRef);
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
      <HoverGlide rows=".airdust-row" className="rounded-[9px] bg-surface-hover" />
      <WindowedRows
        count={rows.length}
        rowHeight={NOTE_ROW_HEIGHT}
        top={LIST_PADDING}
        inView={inView}
        kept={[
          rows.findIndex(({ id }) => id === openNoteId),
          rows.findIndex(({ id }) => id === focusedId),
        ]}
      >
        {(index) => {
          const note = rows[index]!;
          const notice = noticeById.get(note.id);
          if (notice !== undefined) return <PlainNoticeRow key={note.id} notice={notice} />;
          return <NoteListRow key={note.id} note={note} index={indexById.get(note.id) ?? index} />;
        }}
      </WindowedRows>
    </Listbox>
  );
}
