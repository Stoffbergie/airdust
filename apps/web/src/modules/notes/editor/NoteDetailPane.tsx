import { useCallback, useEffect, useRef, useState } from "react";

import { IconButton } from "../../../ui/controls/icon-button.tsx";
import { Icon } from "../../../ui/icons/icon.tsx";
import { tell } from "../../../window/headerNotices.ts";
import type { JumpTo, NoteSummaryView } from "../../../workspace/workspaceTypes.ts";
import { ITEM_SECTIONS } from "../../links/openedLinks.ts";
import type { PagePlace } from "../list/pageTree.ts";
import { editCopy, openInNotes, readNote } from "../noteActions.ts";
import { isKnownReminder } from "../noteReminders.ts";
import { NoteShare } from "../share/NoteShare.tsx";
import type { NoteSharing } from "../share/noteSharing.ts";
import { NoteHeader } from "./NoteHeader.tsx";
import { NoteReader } from "./NoteReader.tsx";
import { NoteWriter } from "./NoteWriter.tsx";
import { useNoteDocument } from "./useNoteDocument.ts";

const NO_PLACE: PagePlace = { path: [], inside: [], insideCount: 0, targets: [] };

interface NoteDetailPaneProps {
  readonly note: NoteSummaryView | undefined;
  /** Goes up when something in the workspace changed. */
  readonly revision: number;
  readonly onOpenNote: (noteId: string) => void;
  /** The pages around this one. Only the Notes section knows them. */
  readonly place?: PagePlace | undefined;
  /** Makes a page inside the one that is open. */
  readonly onNewPage?: ((parentId: string) => void) | undefined;
  readonly onDeleted?: ((noteId: string) => void) | undefined;
  /** Opens the mail, chat or event that a note links to. */
  readonly onJumpTo: JumpTo;
  readonly sharing: NoteSharing;
}

function OwnNote({
  note,
  revision,
  onOpenNote,
  place = NO_PLACE,
  onNewPage,
  onDeleted = () => undefined,
  onJumpTo,
  sharing,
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
      place={place}
      onNewPage={onNewPage === undefined ? undefined : () => onNewPage(note.id)}
      onOpenNote={onOpenNote}
      onDeleted={() => {
        setIsDeleted(true);
        onDeleted(note.id);
      }}
      onRestored={() => {
        setSession((count) => count + 1);
        setIsDeleted(false);
      }}
      sharing={sharing}
      onOpenItem={({ source, targetId, channelId, threadParentId }) => {
        if (source === "reminders") {
          const isKnown =
            targetId !== undefined && isKnownReminder(sharing.reminders.list, targetId);
          const isListed =
            targetId !== undefined && sharing.reminders.list.some((item) => item.id === targetId);
          if (!isListed) {
            tell(
              isKnown
                ? "This reminder is still syncing to Apple Reminders."
                : "This reminder is no longer in Apple Reminders.",
            );
            return;
          }
        }
        onJumpTo(ITEM_SECTIONS[source], targetId, channelId, threadParentId);
      }}
    />
  );
}

/** Apple Notes would lose parts of a note that is written back, so it is read here and copied. */
function AppleNote({
  note,
  revision,
  onOpenNote,
  sharing,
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
  const readAppleNote = useCallback(
    (options?: { readonly silent?: boolean }) => readNote(note.id, options),
    [note.id],
  );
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
                <Icon name="compose" />
              </IconButton>
            )}
            <IconButton label="Open in Notes" onClick={() => openInNotes(note.id)}>
              <Icon name="open" />
            </IconButton>
            {!note.locked && (
              <NoteShare
                noteId={note.id}
                revision={revision}
                sharing={sharing}
                readNote={readAppleNote}
              />
            )}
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
