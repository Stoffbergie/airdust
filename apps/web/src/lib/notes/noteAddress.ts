import { useEffect, useEffectEvent } from "react";

import type { WorkspaceSnapshot } from "@airdust/contracts";

import { followOpenedLinks } from "../desktopHost.ts";
import type { JumpTo, NoteSummaryView } from "../workspaceTypes.ts";

const NOTE_ADDRESS_PATTERN = /^airdust:\/\/note\/([^/?#]+)/;

/** Writes the link that opens a note in Airdust from any other app on this Mac. */
export function writeNoteAddress(noteId: string): string {
  return `airdust://note/${encodeURIComponent(noteId)}`;
}

function readNoteAddress(link: string): string | undefined {
  const [, id] = NOTE_ADDRESS_PATTERN.exec(link) ?? [];
  try {
    return id === undefined ? undefined : decodeURIComponent(id);
  } catch {
    return undefined;
  }
}

/** Opens the notes whose links are clicked in other apps, as soon as there is a list of notes. */
export function useOpenedNoteLinks(ws: {
  readonly snapshot: WorkspaceSnapshot | null;
  readonly libraryNotes: ReadonlyArray<NoteSummaryView>;
  readonly navigateTo: JumpTo;
  readonly setActiveModal: (modal: null) => void;
  readonly setOpenNoteId: (noteId: string) => void;
}): void {
  const isReady = ws.snapshot !== null;
  const open = useEffectEvent((link: string) => {
    const noteId = readNoteAddress(link);
    if (noteId === undefined) return;
    const isListed = ws.libraryNotes.some((note) => note.id === noteId);
    ws.setActiveModal(null);
    ws.navigateTo(isListed ? "notes" : "inbox", noteId);
    if (isListed) ws.setOpenNoteId(noteId);
  });
  useEffect(() => (isReady ? followOpenedLinks(open) : undefined), [isReady]);
}
