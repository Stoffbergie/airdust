import { useCallback, useRef, useState } from "react";

import type { NoteDocument } from "@airdust/contracts";
import type { ItemPlace } from "@airdust/shared/links/itemLink";

import { IconButton } from "../../../ui/controls/icon-button.tsx";
import { Icon } from "../../../ui/icons/icon.tsx";
import type { NoteSummaryView } from "../../../workspace/workspaceTypes.ts";
import { NoteItemIcons } from "../insert/NoteItemIcons.tsx";
import { NotePagesInside } from "../list/NotePagesInside.tsx";
import { NotePlaceMenu } from "../list/NotePlaceMenu.tsx";
import type { PagePlace } from "../list/pageTree.ts";
import { deleteNote } from "../noteActions.ts";
import { NoteShare } from "../share/NoteShare.tsx";
import type { NoteSharing } from "../share/noteSharing.ts";
import { NoteGrip } from "./NoteGrip.tsx";
import { NoteHeader } from "./NoteHeader.tsx";
import { NoteTextTools } from "./NoteTextTools.tsx";
import { NoteTitle } from "./NoteTitle.tsx";
import { useLineDragging } from "./useLineDragging.ts";
import { useNoteTools } from "./useNoteTools.ts";
import { useNoteWriting } from "./useNoteWriting.ts";

interface NoteWriterProps {
  readonly note: NoteSummaryView;
  readonly document: NoteDocument;
  readonly place: PagePlace;
  readonly onNewPage: (() => void) | undefined;
  readonly onOpenNote: (noteId: string) => void;
  readonly onDeleted: () => void;
  readonly onRestored?: (() => void) | undefined;
  readonly sharing: NoteSharing;
  readonly onOpenItem: (place: ItemPlace) => void;
}

/** Deletes the note once, however often that is asked meanwhile. */
function useNoteDeletion(deleteOpenNote: () => Promise<void>) {
  const [isDeleting, setIsDeleting] = useState(false);
  const remove = async () => {
    if (isDeleting) return;
    setIsDeleting(true);
    try {
      await deleteOpenNote();
    } finally {
      setIsDeleting(false);
    }
  };
  return { isDeleting, remove };
}

/** Puts the note inside another page, and gives it to someone. */
function WriterActions({
  noteId,
  place,
  writing,
  sharing,
}: Pick<NoteWriterProps, "place" | "sharing"> & {
  readonly noteId: string;
  readonly writing: ReturnType<typeof useNoteWriting>;
}) {
  const { writingRef, filesRevision } = writing;
  const readOwnNote = useCallback(() => Promise.resolve(writingRef.current?.text), [writingRef]);
  return (
    <>
      <NotePlaceMenu noteId={noteId} place={place} />
      <NoteShare
        noteId={noteId}
        revision={filesRevision}
        sharing={sharing}
        readNote={readOwnNote}
      />
    </>
  );
}

/** A note made in Airdust, open for writing. */
export function NoteWriter(props: NoteWriterProps) {
  const {
    note,
    document,
    place,
    onNewPage,
    onOpenNote,
    onDeleted,
    onRestored,
    onOpenItem,
    sharing,
  } = props;
  const rootRef = useRef<HTMLDivElement>(null);
  const { tools, follow, close, askForItem } = useNoteTools(rootRef);
  const writing = useNoteWriting(
    rootRef,
    document,
    { onSelect: follow, onOpenItem },
    sharing.reminders,
  );
  const dragging = useLineDragging(rootRef, writing.writingRef);
  const { title, problem, changeTitle, focusText, save } = writing;
  const { isDeleting, remove } = useNoteDeletion(() =>
    deleteNote(
      { ...note, title, insideCount: place.insideCount },
      save,
      onOpenNote,
      onRestored,
    ).then((isDeleted) => {
      if (isDeleted) onDeleted();
    }),
  );
  const isNew = document.title === "" && document.blocks.length === 0;
  return (
    <>
      <NoteHeader
        note={note}
        title={
          <NoteTitle
            title={title}
            problem={problem}
            path={place.path}
            isNew={isNew}
            isLocked={isDeleting}
            onChange={changeTitle}
            onLeave={focusText}
            onOpenNote={onOpenNote}
          />
        }
        actions={
          <WriterActions noteId={note.id} place={place} writing={writing} sharing={sharing} />
        }
        deletion={
          <IconButton label="Delete" disabled={isDeleting} onClick={() => void remove()}>
            <Icon name="trash" />
          </IconButton>
        }
      />
      <div
        onPointerMove={dragging.follow}
        onPointerDown={(event) => {
          if (event.pointerType === "touch") dragging.follow(event);
        }}
        onPointerLeave={dragging.leave}
        className="relative flex min-h-0 flex-1 flex-col overflow-y-auto"
      >
        <div
          ref={rootRef}
          contentEditable={!isDeleting}
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          aria-label="Note"
          spellCheck={false}
          className={`note-body cursor-text outline-none ${place.inside.length > 0 ? "pb-8!" : "flex-1"}`}
        />
        <NotePagesInside pages={place.inside} onOpenNote={onOpenNote} />
        <NoteItemIcons />
        <NoteGrip
          dragging={dragging}
          writingRef={writing.writingRef}
          reminders={sharing.reminders}
        />
        {tools !== undefined && (
          <NoteTextTools
            tools={tools}
            writingRef={writing.writingRef}
            reminders={sharing.reminders}
            onAskForItem={askForItem}
            onNewPage={onNewPage}
            onClose={close}
          />
        )}
      </div>
    </>
  );
}
