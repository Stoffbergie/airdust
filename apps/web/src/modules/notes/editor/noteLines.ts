import type { NoteBlock } from "@airdust/contracts";
import { numberItems } from "@airdust/shared/notes/noteText";

import { isCollapsed, isWholeBlock, type NoteState, readRange } from "../noteState.ts";
import { createBlockElement } from "./noteBlocks.ts";
import { isSameLine } from "./noteMerge.ts";

interface ShownLine {
  readonly block: NoteBlock;
  readonly itemNumber: number;
  readonly element: HTMLElement;
}

function createLine(noteId: string, block: NoteBlock, itemNumber: number): ShownLine {
  const element = createBlockElement(noteId, block, itemNumber);
  const fixedParts = isWholeBlock(block)
    ? element.children
    : element.querySelectorAll<HTMLElement>(".note-tick");
  for (const part of fixedParts) (part as HTMLElement).contentEditable = "false";
  return { block, itemNumber, element };
}

/** Reads the lines from the start to the end of the selection. */
function readLines(state: NoteState): ReadonlyArray<NoteBlock> {
  const range = readRange(state);
  return range === undefined ? [] : state.blocks.slice(range.first, range.last + 1);
}

/** The lines of an edited note on the page. Lines that did not change stay the same elements. */
export class NoteLines {
  private readonly root: HTMLElement;
  private readonly noteId: string;
  private shown = new Map<string, ShownLine>();

  constructor(root: HTMLElement, noteId: string) {
    this.root = root;
    this.noteId = noteId;
  }

  show(blocks: ReadonlyArray<NoteBlock>): void {
    const itemNumbers = numberItems(blocks);
    const lines = blocks.map((block, index) => {
      const itemNumber = itemNumbers[index] ?? 0;
      const line = this.shown.get(block.id);
      const isSame = line?.itemNumber === itemNumber && isSameLine(line.block, block);
      return isSame ? { ...line, block } : createLine(this.noteId, block, itemNumber);
    });
    const kept = new Set<Element>(lines.map((line) => line.element));
    const replaced = Array.from(this.root.childNodes).filter(
      (node) => !(node instanceof Element && kept.has(node)),
    );
    for (const node of replaced) node.remove();
    let next = this.root.firstElementChild;
    for (const { element } of lines) {
      if (element === next) next = next.nextElementSibling;
      else this.root.insertBefore(element, next);
    }
    this.shown = new Map(lines.map((line) => [line.block.id, line]));
    this.markEmpty(blocks);
  }

  private markEmpty(blocks: ReadonlyArray<NoteBlock>): void {
    const [first] = blocks;
    const isEmpty = blocks.length === 1 && first?.kind === "text" && first.spans.length === 0;
    this.root.toggleAttribute("data-empty", isEmpty);
  }

  /** Shows a line anew, for a browser that left something else in it. */
  forget(blockId: string): void {
    this.shown.delete(blockId);
  }

  /** Marks the empty line the caret is in, and the pictures that are selected. */
  mark(state: NoteState): void {
    const lines = readLines(state);
    const isCaret = isCollapsed(state.selection);
    const isEmptyLine = lines[0]?.kind === "text" && lines[0].spans.length === 0;
    const currentId = isCaret && isEmptyLine ? lines[0]?.id : undefined;
    const selected = isCaret ? [] : lines.filter(isWholeBlock);
    for (const element of this.root.querySelectorAll("[data-current], [data-selected]")) {
      element.removeAttribute("data-current");
      element.removeAttribute("data-selected");
    }
    if (currentId !== undefined) {
      this.shown.get(currentId)?.element.toggleAttribute("data-current", true);
    }
    for (const { id } of selected)
      this.shown.get(id)?.element.toggleAttribute("data-selected", true);
  }

  /** Takes in a line whose words someone typed on the page, which shows them already. */
  adopt(block: NoteBlock): void {
    const line = this.shown.get(block.id);
    if (line !== undefined) this.shown.set(block.id, { ...line, block });
    this.root.removeAttribute("data-empty");
  }
}
