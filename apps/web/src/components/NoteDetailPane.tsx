import { FilePen, SquareArrowOutUpRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { editCopy, openInNotes } from "../lib/notes/noteActions.ts";
import { useNoteDocument } from "../lib/notes/useNoteDocument.ts";
import type { JumpTo, NoteSummaryView } from "../lib/workspaceTypes.ts";
import { NoteHeader } from "./NoteHeader.tsx";
import { NoteReader } from "./NoteReader.tsx";
import { NoteWriter } from "./NoteWriter.tsx";
import { IconButton } from "./ui/icon-button.tsx";

interface NoteDetailPaneProps {
  readonly note: NoteSummaryView | undefined;
  /** Goes up when something in the workspace changed. */
  readonly revision: number;
  readonly onOpenNote: (noteId: string) => void;
  readonly onDeleted?: ((noteId: string) => void) | undefined;
  /** Opens the mail, chat or event that a note links to. */
  readonly onJumpTo: JumpTo;
}

const ITEM_SECTIONS = {
  mail: "inbox",
  teams: "chats",
  slack: "chats",
  calendar: "calendar",
} as const;

function OwnNote({
  note,
  revision,
  onOpenNote,
  onDeleted = () => undefined,
  onJumpTo,
}: NoteDetailPaneProps & { readonly note: NoteSummaryView }) {
  const [session, setSession] = useState(0);
  const [isDeleted, setIsDeleted] = useState(false);
  const document = useNoteDocument(note, revision);
  if (isDeleted) {
    return (
      <div className="flex flex-1 items-center justify-center px-8 text-[13px] text-ink-muted">
        Select a note
      </div>
    );
  }
  if (document === undefined) return null;
  if (document === null) {
    return (
      <p className="px-6 pt-[26px] text-[15px] text-ink-muted">This note could not be read.</p>
    );
  }
  return (
    <NoteWriter
      key={session}
      note={note}
      document={document}
      onOpenNote={onOpenNote}
      onDeleted={() => {
        setIsDeleted(true);
        onDeleted(note.id);
      }}
      onRestored={() => {
        setSession((count) => count + 1);
        setIsDeleted(false);
      }}
      onOpenItem={({ source, targetId, channelId, threadParentId }) =>
        onJumpTo(ITEM_SECTIONS[source], targetId, channelId, threadParentId)
      }
    />
  );
}

/** Apple Notes would lose parts of a note that is written back, so it is read here and copied. */
function AppleNote({
  note,
  revision,
  onOpenNote,
}: NoteDetailPaneProps & { readonly note: NoteSummaryView }) {
  const isShown = useRef(false);
  useEffect(() => {
    isShown.current = true;
    return () => {
      isShown.current = false;
    };
  }, []);
  const copy = () =>
    editCopy(note.id, (copyId) => {
      if (isShown.current) onOpenNote(copyId);
    });
  return (
    <>
      <NoteHeader
        note={note}
        title={
          <h2 className="min-w-0 truncate text-[16px] leading-[22px] font-[650] tracking-[-0.012em] text-ink">
            {note.title || "New note"}
          </h2>
        }
        actions={
          <>
            {!note.locked && (
              <IconButton label="Edit a copy" onClick={() => void copy()}>
                <FilePen size={17} strokeWidth={1.6} />
              </IconButton>
            )}
            <IconButton label="Open in Notes" onClick={() => openInNotes(note.id)}>
              <SquareArrowOutUpRight size={17} strokeWidth={1.6} />
            </IconButton>
          </>
        }
      />
      <div className="min-h-0 flex-1 overflow-y-auto">
        <NoteReader note={note} revision={revision} />
      </div>
    </>
  );
}

/** One note in full. One made in Airdust can be written in, one of Apple Notes can be read. */
export function NoteDetailPane({ note, ...actions }: NoteDetailPaneProps) {
  if (note === undefined) {
    return (
      <main className="airdust-sheet-canvas flex min-w-0 items-center justify-center px-8 text-[13px] text-ink-muted">
        Select a note
      </main>
    );
  }
  const Note = note.isOwn ? OwnNote : AppleNote;
  return (
    <main className="airdust-sheet-canvas flex min-w-0 flex-col overflow-hidden">
      <Note key={note.id} note={note} {...actions} />
    </main>
  );
}
