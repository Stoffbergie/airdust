import type { NoteSummaryView } from "../lib/workspaceTypes.ts";
import { ListHeaderBar } from "./ListHeaderBar.tsx";
import { NoteDetailPane } from "./NoteDetailPane.tsx";
import { NoteList } from "./NoteList.tsx";

interface NotesLibraryViewProps {
  readonly notes: ReadonlyArray<NoteSummaryView>;
  readonly openNoteId: string | null;
  /** Goes up when something in the workspace changed. */
  readonly revision: number;
  readonly shortcutsDisabled: boolean;
  readonly onOpenNote: (noteId: string) => void;
  readonly onOpenSearch: () => void;
  readonly onOpenCompose: () => void;
}

/** Every note next to the one that is open, shown when Notes is in the sidebar. */
export function NotesLibraryView(props: NotesLibraryViewProps) {
  const { notes } = props;
  const openNote = notes.find((note) => note.id === props.openNoteId) ?? notes[0];
  return (
    <>
      <section className="airdust-sheet-list flex min-w-0 flex-col overflow-hidden">
        <ListHeaderBar
          title="Notes"
          onOpenSearch={props.onOpenSearch}
          onOpenCompose={props.onOpenCompose}
        />
        {notes.length === 0 ? (
          <p className="px-5 py-[13px] text-[13.5px] text-ink-muted">No notes yet</p>
        ) : (
          <NoteList
            notes={notes}
            openNoteId={openNote?.id}
            shortcutsDisabled={props.shortcutsDisabled}
            onOpenNote={props.onOpenNote}
          />
        )}
      </section>
      <NoteDetailPane note={openNote} revision={props.revision} />
    </>
  );
}
