import { useLayoutEffect, useRef } from "react";

import type { NoteDocument } from "@airdust/contracts";

import { copyNoteLines } from "../lib/notes/copyNoteLines.ts";
import { renderNoteBlocks } from "../lib/notes/noteBlocks.ts";
import { useNoteDocument } from "../lib/notes/useNoteDocument.ts";
import type { NoteSummaryView } from "../lib/workspaceTypes.ts";

function NoteLines({ document }: { readonly document: NoteDocument }) {
  const rootRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (root === null) return undefined;
    renderNoteBlocks(root, document.id, document.blocks);
    const copy = (event: ClipboardEvent) => copyNoteLines(event, root, document.blocks);
    root.addEventListener("copy", copy);
    return () => root.removeEventListener("copy", copy);
  }, [document]);
  return <article ref={rootRef} aria-label={document.title} className="note-body" />;
}

function describeEmptyNote(
  note: NoteSummaryView,
  document: NoteDocument | null | undefined,
): string | undefined {
  if (note.locked) return "This note is locked. Open it in Notes to read it.";
  if (document === undefined) return undefined;
  if (document === null) return "This note could not be read.";
  if (document.blocks.length > 0) return undefined;
  return document.isMissing === true ? "Notes has not saved this text on your Mac yet." : "No text";
}

/** Shows an Apple note in full. It cannot be typed in, because Apple Notes would lose parts of it. */
export function NoteReader({
  note,
  revision,
}: {
  readonly note: NoteSummaryView;
  readonly revision: number;
}) {
  const document = useNoteDocument(note, revision);
  const emptyText = describeEmptyNote(note, document);
  if (emptyText !== undefined) {
    return <p className="px-6 pt-[26px] text-[15px] leading-6 text-ink-muted">{emptyText}</p>;
  }
  return document === null || document === undefined ? null : <NoteLines document={document} />;
}
