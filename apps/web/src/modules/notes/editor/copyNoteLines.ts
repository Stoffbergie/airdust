import type { NoteBlock } from "@airdust/contracts";
import { blockToText, cellToLine, numberItems } from "@airdust/shared/notes/noteText";

/**
 * Reads the selected words of a line or cell. Returns undefined when the selection only touches its
 * edge, which browsers do for the next line after a triple click.
 */
function readSelected(selected: Range, element: Element): string | undefined {
  const part = document.createRange();
  part.selectNodeContents(element);
  if (selected.compareBoundaryPoints(Range.START_TO_START, part) > 0) {
    part.setStart(selected.startContainer, selected.startOffset);
  }
  if (selected.compareBoundaryPoints(Range.END_TO_END, part) < 0) {
    part.setEnd(selected.endContainer, selected.endOffset);
  }
  const text = part.toString();
  const hasContent = text !== "" || part.cloneContents().querySelector("img, br") !== null;
  return hasContent ? text : undefined;
}

/** Reads the selected cells of a table, one row on each line. */
function readSelectedRows(selected: Range, table: Element): string | undefined {
  const rows = Array.from(table.querySelectorAll("tr"), (row) =>
    Array.from(row.cells, (cell) => readSelected(selected, cell)).filter(
      (text) => text !== undefined,
    ),
  ).filter((cells) => cells.length > 0);
  return rows.length === 0
    ? undefined
    : rows.map((cells) => cells.map(cellToLine).join(" | ")).join("\n");
}

/** Copies the page as it looks, with line breaks that other apps keep. */
function copyPage(selected: Range): string {
  const page = document.createElement("div");
  page.append(selected.cloneContents());
  for (const button of page.querySelectorAll("button")) button.remove();
  page.style.whiteSpace = "pre-wrap";
  return page.outerHTML;
}

/**
 * Copies lines of a note with their numbers, bullets and ticks, which the page only draws. A part
 * of one line is copied by the browser.
 */
export function copyNoteLines(
  event: ClipboardEvent,
  root: Element,
  blocks: ReadonlyArray<NoteBlock>,
): void {
  const selection = document.getSelection();
  if (event.clipboardData === null || selection === null || selection.rangeCount === 0) return;
  const selected = selection.getRangeAt(0);
  const itemNumbers = numberItems(blocks);
  const lines = blocks.flatMap((block, index) => {
    const line = root.children[index];
    if (line === undefined) return [];
    if (block.kind === "table") return readSelectedRows(selected, line) ?? [];
    const text = readSelected(selected, line);
    if (text === undefined) return [];
    return blockToText({ ...block, spans: [{ text }] }, itemNumbers[index] ?? 0);
  });
  if (lines.length < 2) return;
  event.preventDefault();
  event.clipboardData.setData("text/plain", lines.join("\n"));
  event.clipboardData.setData("text/html", copyPage(selected));
}
