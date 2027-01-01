// @effect-diagnostics globalFetch:off
import { fetchFromDaemon } from "@airdust/client-runtime/daemonClient";
import type { NoteFile } from "@airdust/contracts";
import { type FailureAnswer, readFailure } from "@airdust/shared/app/knownFailure";

import { saveAsDownload } from "../../window/desktopHost.ts";
import { tell } from "../../window/headerNotices.ts";
import { showFailure } from "../../window/notices.ts";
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

/** Gets a file in a note as it was put there, or nothing when it is not on this Mac. */
export async function fetchNoteFile(noteId: string, file: NoteFile): Promise<File | undefined> {
  await flushOpenNote(noteId);
  const response = await fetchFromDaemon(`${noteFileUrl(noteId, file.id)}?original`);
  if (response.status === 404) return undefined;
  if (!response.ok) {
    const answer = (await response.json().catch(() => ({}))) as Partial<FailureAnswer>;
    throw readFailure(answer, `File download failed: ${String(response.status)}`);
  }
  const content = await response.blob();
  return new File([content], withEnding(file.name, content, response), { type: content.type });
}

async function saveNoteFile(noteId: string, file: NoteFile): Promise<void> {
  try {
    const original = await fetchNoteFile(noteId, file);
    if (original === undefined) tell("This file is not on this Mac.");
    else saveAsDownload(original, original.name);
  } catch (error) {
    showFailure(error, "The file could not be saved");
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
