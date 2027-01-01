import { Trash2 } from "lucide-react";
import { type KeyboardEvent, useCallback, useRef, useState } from "react";

import type { NoteDocument } from "@airdust/contracts";
import type { ItemPlace } from "@airdust/shared/itemLink";

import { deleteNote } from "../lib/notes/noteActions.ts";
import type { SaveProblem } from "../lib/notes/noteSaver.ts";
import type { NoteSharing } from "../lib/notes/noteSharing.ts";
import type { PagePlace } from "../lib/notes/pageTree.ts";
import { useLineDragging } from "../lib/notes/useLineDragging.ts";
import { useNoteTools } from "../lib/notes/useNoteTools.ts";
import { useNoteWriting } from "../lib/notes/useNoteWriting.ts";
import type { NoteSummaryView } from "../lib/workspaceTypes.ts";
import { NoteGrip } from "./NoteGrip.tsx";
import { NoteHeader } from "./NoteHeader.tsx";
import { NoteItemIcons } from "./NoteItemIcons.tsx";
import { NotePagesInside } from "./NotePagesInside.tsx";
import { NotePath } from "./NotePath.tsx";
import { NoteShare } from "./NoteShare.tsx";
import { NoteTextTools } from "./NoteTextTools.tsx";
import { IconButton } from "./ui/icon-button.tsx";

const PROBLEM_LABELS: Readonly<Record<SaveProblem, string>> = {
  "not-saved": "Not saved yet",
  "too-long": "Too long to save",
};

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
  const writing = useNoteWriting(rootRef, document, { onSelect: follow, onOpenItem });
  const dragging = useLineDragging(rootRef, writing.writingRef);
  const { title, problem, changeTitle, focusText, save } = writing;
  const [isDeleting, setIsDeleting] = useState(false);
  const hasPagesInside = place.inside.length > 0;
  const isNew = document.title === "" && document.blocks.length === 0;
  const pressTitleKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") event.currentTarget.blur();
    if (event.key !== "Enter" && event.key !== "ArrowDown") return;
    event.preventDefault();
    focusText();
  };
  const remove = async () => {
    if (isDeleting) return;
    setIsDeleting(true);
    try {
      if (
        await deleteNote(
          { ...note, title, insideCount: place.insideCount },
          save,
          onOpenNote,
          onRestored,
        )
      )
        onDeleted();
    } finally {
      setIsDeleting(false);
    }
  };
  const readOwnNote = useCallback(
    () => Promise.resolve(writing.writingRef.current?.text),
    [writing.writingRef],
  );
  return (
    <>
      <NoteHeader
        note={note}
        title={
          <>
            <NotePath pages={place.path} onOpenNote={onOpenNote} />
            <input
              value={title}
              aria-label="Note name"
              placeholder="Title"
              autoFocus={isNew}
              readOnly={isDeleting}
              spellCheck={false}
              onChange={(event) => changeTitle(event.target.value)}
              onKeyDown={pressTitleKey}
              className="note-title -ml-1.5 max-w-full min-w-[60px] truncate rounded-[7px] px-1.5 py-0.5 text-[16px] leading-[22px] font-[650] tracking-[-0.012em] text-ink outline-none placeholder:text-ink-muted hover:bg-[color-mix(in_oklab,var(--ink)_4%,transparent)] focus:bg-[color-mix(in_oklab,var(--ink)_5%,transparent)]"
            />
            {problem !== undefined && (
              <span role="status" className="shrink-0 text-[12.5px] text-ink-muted">
                {PROBLEM_LABELS[problem]}
              </span>
            )}
          </>
        }
        actions={
          <NoteShare
            noteId={note.id}
            revision={writing.filesRevision}
            sharing={sharing}
            readNote={readOwnNote}
          />
        }
        deletion={
          <IconButton label="Delete" disabled={isDeleting} onClick={() => void remove()}>
            <Trash2 size={17} strokeWidth={1.6} />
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
          className={`note-body cursor-text outline-none ${hasPagesInside ? "pb-8!" : "flex-1"}`}
        />
        <NotePagesInside pages={place.inside} onOpenNote={onOpenNote} />
        <NoteItemIcons />
        <NoteGrip dragging={dragging} />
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
