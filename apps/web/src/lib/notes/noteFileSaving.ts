// @effect-diagnostics globalFetch:off
import { toast } from "@ui-sdk/react/toast";

import type { NoteFile } from "@airdust/contracts";

import { saveAsDownload } from "../desktopHost.ts";
import { flushOpenNote } from "./noteSaver.ts";

/** Where a window gets a picture or another file in a note. */
export function noteFileUrl(noteId: string, fileId: string): string {
  return `/api/note-files/${encodeURIComponent(noteId)}/${encodeURIComponent(fileId)}`;
}

function readHeaderEnding(response: Response): string {
  const disposition = response.headers.get("content-disposition") ?? "";
  const match = /filename="[^"]*(\.[a-z0-9]{1,10})"/i.exec(disposition);
  return match?.[1] ?? "";
}

/**
 * Gives a saved file the ending of what is in it, by which other apps open it. Drawings have none,
 * Apple attachments may carry a display title without an extension, and a copy of a photo that was
 * not on this Mac holds a smaller JPEG of it.
 */
function withEnding(name: string, content: Blob, response: Response): string {
  const [, pictureType] = /^image\/(\w+)$/.exec(content.type) ?? [];
  if (pictureType !== undefined) {
    const ending = name.toLowerCase().replace(/\.jpg$/, ".jpeg");
    return ending.endsWith(`.${pictureType}`) ? name : `${name}.${pictureType}`;
  }
  const headerEnding = readHeaderEnding(response);
  if (headerEnding === "") return name;
  const lowerName = name.toLowerCase();
  const lowerEnd = headerEnding.toLowerCase();
  if (lowerName.endsWith(lowerEnd) || (lowerEnd === ".jpeg" && lowerName.endsWith(".jpg"))) {
    return name;
  }
  return `${name}${headerEnding}`;
}

async function saveNoteFile(noteId: string, file: NoteFile): Promise<void> {
  try {
    await flushOpenNote(noteId);
    const response = await fetch(`${noteFileUrl(noteId, file.id)}?original`);
    if (!response.ok) {
      const isMissing = response.status === 404;
      toast(isMissing ? "This file is not on this Mac." : "The file could not be saved.");
      return;
    }
    const content = await response.blob();
    saveAsDownload(content, withEnding(file.name, content, response));
  } catch {
    toast("The file could not be saved.");
  }
}

/** Makes the button that saves a file in a note as it was put there, not the preview of it. */
export function createSaveButton(noteId: string, file: NoteFile): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "note-save";
  button.ariaLabel = `Save ${file.name}`;
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    void saveNoteFile(noteId, file);
  });
  return button;
}
