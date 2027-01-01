import { saveDesktopPageAsPdf } from "../../../window/desktopHost.ts";
import { showFailure } from "../../../window/notices.ts";
import { renderNoteBlocks } from "../editor/noteBlocks.ts";
import type { NoteText } from "../editor/noteMerge.ts";

/** Waits until every picture is there, or known to be missing. */
async function loadPictures(page: HTMLElement): Promise<void> {
  const pictures = [...page.querySelectorAll("img")];
  await Promise.all(
    pictures.map((picture) => {
      picture.loading = "eager";
      return picture.decode().catch(() => undefined);
    }),
  );
}

/** Serializes PDF exports so two overlapping calls never expose two `.note-print` trees at once. */
let activeExport: Promise<unknown> = Promise.resolve();

/** Saves a note as a PDF, on white whatever the theme is. Tells whether it is in Downloads. */
export function saveNoteAsPdf(noteId: string, note: NoteText): Promise<boolean> {
  const run = activeExport.then(() => runNoteExport(noteId, note));
  activeExport = run.catch(() => false);
  return run;
}

async function runNoteExport(noteId: string, { title, blocks }: NoteText): Promise<boolean> {
  const page = document.createElement("div");
  page.className = "note-print";
  page.dataset["theme"] = "plain";
  const name = document.createElement("h1");
  name.textContent = title;
  const text = document.createElement("div");
  text.className = "note-body";
  renderNoteBlocks(text, noteId, blocks);
  page.append(name, text);
  document.body.append(page);
  try {
    await loadPictures(page);
    return await saveDesktopPageAsPdf(title === "" ? "Note" : title);
  } catch (error) {
    showFailure(error, "The PDF could not be made.");
    return false;
  } finally {
    page.remove();
  }
}
