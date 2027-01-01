import { useEffect, useRef, useState } from "react";

import { callDaemonRpc } from "@airdust/client-runtime/daemonClient";
import type { NoteDocument } from "@airdust/contracts";

import type { NoteSummaryView } from "../../../workspace/workspaceTypes.ts";

interface LoadedNote {
  readonly noteId: string;
  /** The state of the workspace in which this text was asked for. It starts again with the daemon. */
  readonly revision: number;
  /** Counts up with every time a note is asked for. */
  readonly request: number;
  /** Null when the note is gone or could not be read. */
  readonly document: NoteDocument | null;
}

/**
 * Takes in an answer, unless a newer one came first. The loaded note stays the same when nothing in
 * it changed, so that a selection in it stays.
 */
function takeAnswer(previous: LoadedNote | undefined, next: LoadedNote): LoadedNote {
  if (previous?.noteId !== next.noteId) return next;
  if (previous.request > next.request) return previous;
  const isSame = JSON.stringify(previous.document) === JSON.stringify(next.document);
  return isSame ? { ...next, document: previous.document } : next;
}

/**
 * Loads the lines of an unlocked note, and loads them again whenever something in the workspace
 * changed. The note in the list stays the same when only a table or file in it arrived.
 */
export function useNoteDocument(
  note: NoteSummaryView,
  revision: number,
): NoteDocument | null | undefined {
  const lastRequest = useRef(0);
  const openId = useRef(note.id);
  const [loaded, setLoaded] = useState<LoadedNote>();
  useEffect(() => {
    openId.current = note.id;
    if (note.locked) return;
    const noteId = note.id;
    lastRequest.current += 1;
    const request = lastRequest.current;
    const isOpen = () => openId.current === noteId;
    callDaemonRpc<NoteDocument | null>("notes.get", { id: noteId })
      .then((document) => {
        if (isOpen())
          setLoaded((previous) => takeAnswer(previous, { noteId, revision, request, document }));
      })
      .catch(() => {
        if (!isOpen()) return;
        setLoaded((previous) =>
          previous?.noteId === noteId ? previous : { noteId, revision, request, document: null },
        );
      });
  }, [note, revision]);
  return loaded?.noteId === note.id ? loaded.document : undefined;
}
