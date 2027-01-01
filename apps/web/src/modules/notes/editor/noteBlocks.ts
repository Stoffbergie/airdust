import type { NoteBlock, NoteBlockKind, NoteFile } from "@airdust/contracts";
import { numberItems } from "@airdust/shared/notes/noteText";

import { createSaveButton, noteFileUrl } from "../noteFileSaving.ts";
import { fillWithSpans } from "./noteSpans.ts";

const BLOCK_TAGS: Readonly<Record<NoteBlockKind, string>> = {
  heading: "h2",
  subheading: "h3",
  text: "p",
  check: "div",
  bullet: "div",
  number: "div",
  quote: "blockquote",
  code: "pre",
  table: "table",
  picture: "figure",
  file: "figure",
};

function createTick(isDone: boolean): HTMLElement {
  const tick = document.createElement("span");
  tick.className = "note-tick";
  tick.role = "checkbox";
  tick.ariaChecked = String(isDone);
  tick.ariaLabel = isDone ? "Done" : "Not done";
  return tick;
}

function fillTable(element: HTMLElement, rows: NonNullable<NoteBlock["rows"]>): void {
  const body = document.createElement("tbody");
  for (const row of rows) {
    const rowElement = document.createElement("tr");
    for (const cell of row) {
      const cellElement = document.createElement("td");
      fillWithSpans(cellElement, cell);
      rowElement.append(cellElement);
    }
    body.append(rowElement);
  }
  element.append(body);
}

function createFileName(file: NoteFile): HTMLElement {
  const element = document.createElement("span");
  element.className = "note-file";
  element.textContent = file.name;
  return element;
}

function fillPicture(element: HTMLElement, noteId: string, file: NoteFile): void {
  const picture = document.createElement("img");
  picture.src = noteFileUrl(noteId, file.id);
  picture.alt = file.name;
  picture.loading = "lazy";
  picture.draggable = false;
  picture.addEventListener("error", () => picture.replaceWith(createFileName(file)));
  element.append(picture, createSaveButton(noteId, file));
}

/** Makes the element that shows one line. */
export function createBlockElement(
  noteId: string,
  block: NoteBlock,
  itemNumber: number,
): HTMLElement {
  const element = document.createElement(BLOCK_TAGS[block.kind]);
  element.dataset["id"] = block.id;
  element.dataset["kind"] = block.kind;
  if (block.indent !== undefined) element.style.setProperty("--indent", String(block.indent));
  if (block.kind === "table") {
    fillTable(element, block.rows ?? []);
  } else if (block.kind === "picture" && block.file !== undefined) {
    fillPicture(element, noteId, block.file);
  } else if (block.kind === "file" && block.file !== undefined) {
    element.append(createFileName(block.file), createSaveButton(noteId, block.file));
  } else {
    fillWithSpans(element, block.spans);
  }
  element.toggleAttribute("data-done", block.isDone === true);
  if (block.kind === "check") element.prepend(createTick(block.isDone === true));
  if (block.kind === "number") element.dataset["number"] = `${String(itemNumber)}.`;
  return element;
}

/** Shows the lines of a note in an element, in place of what was there. */
export function renderNoteBlocks(
  root: HTMLElement,
  noteId: string,
  blocks: ReadonlyArray<NoteBlock>,
): void {
  const itemNumbers = numberItems(blocks);
  root.replaceChildren(
    ...blocks.map((block, index) => createBlockElement(noteId, block, itemNumbers[index] ?? 0)),
  );
}
