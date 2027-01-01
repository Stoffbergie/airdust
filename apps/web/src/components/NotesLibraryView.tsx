import { useMemo, useState } from "react";

import type { NoteSharing } from "../lib/notes/noteSharing.ts";
import { findPageAfter, listPageRows, readPagePlace } from "../lib/notes/pageTree.ts";
import { useRowNotices } from "../lib/rowNotices.ts";
import type { JumpTo, NoteSummaryView } from "../lib/workspaceTypes.ts";
import { ListHeaderBar } from "./ListHeaderBar.tsx";
import { NoteDetailPane } from "./NoteDetailPane.tsx";
import { NoteList } from "./NoteList.tsx";
import { RowNoticeNews } from "./RowNoticeNews.tsx";

interface NotesLibraryViewProps {
  readonly notes: ReadonlyArray<NoteSummaryView>;
  readonly openNoteId: string | null;
  /** Goes up when something in the workspace changed. */
  readonly revision: number;
  readonly shortcutsDisabled: boolean;
  readonly onOpenNote: (noteId: string | null) => void;
  readonly onOpenSearch: () => void;
  /** Makes a note, at the top or inside another one. */
  readonly onNewNote: (parentId?: string) => void;
  readonly onJumpTo: JumpTo;
  readonly sharing: NoteSharing;
}

/** The notes next to the one that is open. */
export function NotesLibraryView(props: NotesLibraryViewProps) {
  const { openNoteId } = props;
  const notes = useMemo(() => listPageRows(props.notes), [props.notes]);
  const { rows, noticeById } = useRowNotices("notes", notes);
  const [shownId, setShownId] = useState<string>();
  const findIndex = (noteId: string | null | undefined) =>
    notes.findIndex((note) => note.id === noteId);
  const pickedIndex = findIndex(openNoteId);
  const openIndex = Math.max(0, pickedIndex === -1 ? findIndex(shownId) : pickedIndex);
  const openNote = notes[openIndex];
  if (openNote !== undefined && openNote.id !== shownId) setShownId(openNote.id);
  const place = useMemo(() => readPagePlace(notes, openIndex), [notes, openIndex]);
  const openNextNote = (deletedId: string) => {
    if (openNoteId !== null && openNoteId !== deletedId) return;
    if (openNote !== undefined && openNote.id !== deletedId) {
      props.onOpenNote(openNote.id);
      return;
    }
    props.onOpenNote(findPageAfter(notes, openIndex)?.id ?? null);
  };
  return (
    <>
      <section className="airdust-sheet-list flex min-w-0 flex-col overflow-hidden">
        <ListHeaderBar
          title="Notes"
          onOpenSearch={props.onOpenSearch}
          composeLabel="New note"
          onOpenCompose={() => props.onNewNote()}
        />
        <RowNoticeNews noticeById={noticeById} />
        {rows.length === 0 ? (
          <p className="px-5 py-[13px] text-[13.5px] text-ink-muted">No notes yet</p>
        ) : (
          <NoteList
            notes={notes}
            rows={rows}
            noticeById={noticeById}
            openNoteId={openNote?.id}
            shortcutsDisabled={props.shortcutsDisabled}
            onOpenNote={props.onOpenNote}
          />
        )}
      </section>
      <NoteDetailPane
        note={openNote}
        revision={props.revision}
        onOpenNote={props.onOpenNote}
        place={place}
        onNewPage={props.onNewNote}
        onDeleted={openNextNote}
        onJumpTo={props.onJumpTo}
        sharing={props.sharing}
      />
    </>
  );
}
