import type { NoteBlock, NoteSpan } from "@airdust/contracts";
import type { ItemPlace } from "@airdust/shared/links/itemLink";

import { deleteSelected } from "../noteDeletion.ts";
import {
  caretAt,
  describePlace,
  isCollapsed,
  isSamePoint,
  type NotePoint,
  type NoteState,
  openState,
  startOf,
  withLastLine,
} from "../noteState.ts";
import { copySelected, pasteInto, readPastedFiles } from "./noteClipboard.ts";
import { readDomSelection, readInputTarget, readTypedBlock, showSelection } from "./noteDom.ts";
import { formatTyped } from "./noteFormatting.ts";
import { NoteHistory } from "./noteHistory.ts";
import {
  applyNoteInput,
  applyNoteKey,
  describeTypingBurst,
  isPlainTyping,
  pickNextFormat,
  readHistoryKey,
} from "./noteInput.ts";
import { NoteLines } from "./noteLines.ts";
import { applyMergedText, type MergedText } from "./noteMerge.ts";
import {
  handleItemKey,
  handleNoteClick,
  isInNoteTools,
  readDrop,
  readItemAt,
} from "./noteMouse.ts";

interface NoteEditorListeners {
  readonly onChange: (blocks: ReadonlyArray<NoteBlock>) => void;
  /** Tells when a word begins that takes several keys, and when it is done. */
  readonly onComposing: (isComposing: boolean) => void;
  /** Tells what is selected, or nothing when someone went elsewhere or is still selecting. */
  readonly onSelect: (state: NoteState | undefined) => void;
  /** Takes files that were pasted or dropped where the caret is now. */
  readonly onFiles: (files: ReadonlyArray<File>) => void;
  readonly onOpenItem: (place: ItemPlace) => void;
}

/**
 * The text of a note that can be edited on the page. The browser only types letters inside a line.
 * Everything else is worked out here, so the page always shows exactly what is saved.
 */
export class NoteEditor {
  private readonly noteId: string;
  private readonly root: HTMLElement;
  private readonly lines: NoteLines;
  private readonly history = new NoteHistory();
  private readonly listeners: NoteEditorListeners;
  private state: NoteState;
  /** Formats picked without a selection, for the next words. */
  private nextFormat: Partial<NoteSpan> = {};
  /** A word that takes several keys: where it begins, its formats, and how it was before it. */
  private composed:
    | {
        readonly from: NotePoint;
        readonly format: Partial<NoteSpan>;
        readonly before: NoteState;
      }
    | undefined;
  private isSelecting = false;
  private afterCompose: Array<() => void> = [];

  constructor(
    root: HTMLElement,
    note: { readonly id: string; readonly blocks: ReadonlyArray<NoteBlock> },
    listeners: NoteEditorListeners,
  ) {
    this.noteId = note.id;
    this.root = root;
    this.lines = new NoteLines(root, note.id);
    this.listeners = listeners;
    this.state = openState(note.blocks);
    this.lines.show(this.state.blocks);
  }

  /** Follows what someone does in the text, until the returned function is called. */
  listen(): () => void {
    const controller = new AbortController();
    const { signal } = controller;
    const { root } = this;
    root.addEventListener("beforeinput", (event) => this.takeInput(event), { signal });
    root.addEventListener("input", () => this.takeTypedText(), { signal });
    root.addEventListener("compositionstart", () => this.startComposing(), { signal });
    root.addEventListener("compositionend", (event) => this.stopComposing(event.data), {
      signal,
    });
    root.addEventListener("keydown", (event) => this.takeKey(event), { signal });
    root.addEventListener("mousedown", (event) => this.pressMouse(event), { signal });
    root.addEventListener("click", (event) => this.click(event), { signal });
    root.addEventListener("copy", (event) => this.copy(event), { signal });
    root.addEventListener("cut", (event) => this.copy(event), { signal });
    root.addEventListener("paste", (event) => this.paste(event), { signal });
    root.addEventListener("dragstart", (event) => event.preventDefault(), { signal });
    root.addEventListener("drop", (event) => this.takeDrop(event), { signal });
    root.addEventListener("focusin", () => this.tellSelection(), { signal });
    root.addEventListener("focusout", (event) => this.leave(event), { signal });
    document.addEventListener("mouseup", () => this.endSelecting(), { signal });
    document.addEventListener("selectionchange", () => this.readSelection(), { signal });
    return () => {
      this.stopComposing();
      controller.abort();
    };
  }

  /** Puts the caret before the first word. */
  focusStart(): void {
    this.state = { ...this.state, selection: caretAt(startOf(this.state.blocks[0]!)) };
    showSelection(this.root, this.state.selection);
  }

  /** Goes back to the text, with the same part of it selected. */
  focus(): void {
    showSelection(this.root, this.state.selection);
    this.tellSelection();
  }

  /** Reads the editor's current blocks and selection. */
  readState(): NoteState {
    return this.state;
  }

  /** Runs a change now, or once active text composition finishes. */
  afterComposing(work: () => void): void {
    if (this.composed === undefined) work();
    else this.afterCompose.push(work);
  }

  /** Changes the text where it is selected. */
  edit(change: (state: NoteState) => NoteState): void {
    const next = change(this.state);
    if (next === this.state) return;
    this.change(next);
    this.tellSelection();
  }

  /** Shows text that another window changed, with the caret in the same words as before. */
  replaceText(merged: MergedText): void {
    const next = applyMergedText(this.state, merged);
    if (next === undefined) return;
    this.history.clear();
    this.show(next);
  }

  private show(state: NoteState): void {
    this.state = { ...state, blocks: withLastLine(state.blocks) };
    this.nextFormat = {};
    this.lines.show(this.state.blocks);
    if (document.activeElement === this.root) showSelection(this.root, this.state.selection);
    this.markSelection();
  }

  private change(next: NoteState | undefined, typedIn = ""): void {
    if (next === undefined) return;
    if (next.blocks !== this.state.blocks) this.history.add(this.state, typedIn);
    this.show(next);
    this.listeners.onChange(this.state.blocks);
  }

  private moveInHistory(step: "undo" | "redo"): void {
    const next = this.history[step](this.state);
    if (next === undefined) return;
    this.show(next);
    this.listeners.onChange(this.state.blocks);
  }

  private readSelection(): void {
    if (this.composed !== undefined) return;
    const next = readDomSelection(this.root, this.state.blocks);
    if (next === undefined) return;
    const { selection } = this.state;
    if (isSamePoint(next.anchor, selection.anchor) && isSamePoint(next.focus, selection.focus)) {
      return;
    }
    this.nextFormat = {};
    this.history.endTyping();
    this.state = { ...this.state, selection: next };
    this.markSelection();
  }

  private markSelection(): void {
    this.lines.mark(this.state);
    this.tellSelection();
  }

  private tellSelection(): void {
    const isFocused = document.activeElement === this.root || isInNoteTools(document.activeElement);
    const isHere = isFocused && !this.isSelecting && this.composed === undefined;
    if (isHere) this.listeners.onSelect(this.state);
  }

  private leave({ relatedTarget }: FocusEvent): void {
    if (!isInNoteTools(relatedTarget)) this.listeners.onSelect(undefined);
  }

  private endSelecting(): void {
    if (!this.isSelecting) return;
    this.isSelecting = false;
    this.readSelection();
    this.tellSelection();
  }

  private takeDrop(event: DragEvent): void {
    const { files, point } = readDrop(event, this.root, this.state);
    if (files.length === 0) return;
    if (point !== undefined) this.select({ ...this.state, selection: caretAt(point) });
    this.listeners.onFiles(files);
  }

  private takeInput(event: InputEvent): void {
    if (this.composed !== undefined || event.inputType === "insertCompositionText") return;
    this.readSelection();
    if (isPlainTyping(event, this.nextFormat)) return;
    event.preventDefault();
    if (event.inputType === "historyUndo") return this.moveInHistory("undo");
    if (event.inputType === "historyRedo") return this.moveInHistory("redo");
    const picked = pickNextFormat(this.state, event.inputType, this.nextFormat);
    if (picked !== undefined) {
      this.nextFormat = picked;
      return;
    }
    const next = applyNoteInput(this.state, {
      type: event.inputType,
      text: event.data ?? event.dataTransfer?.getData("text/plain") ?? "",
      target: readInputTarget(this.root, this.state.blocks, event),
      format: this.nextFormat,
    });
    this.change(next, describeTypingBurst(this.state, event.inputType));
  }

  /** Takes in what the browser typed on the page. */
  private takeTypedText(recordHistory = true): void {
    if (this.composed !== undefined) return;
    const result = readTypedBlock(this.root, this.state.blocks);
    if (result === undefined) return;
    const { block, typed, point } = result;
    if (recordHistory) this.history.add(this.state, `insert:${describePlace(point)}`);
    this.state = {
      blocks: this.state.blocks.map((line) => (line === block ? typed : line)),
      selection: caretAt(point),
    };
    this.lines.adopt(typed);
    this.markSelection();
    this.listeners.onChange(this.state.blocks);
  }

  private startComposing(): void {
    this.readSelection();
    const { nextFormat: format, state: before } = this;
    if (!isCollapsed(before.selection)) this.show(deleteSelected(before));
    this.composed = { from: this.state.selection.focus, format, before };
    this.listeners.onComposing(true);
  }

  /** Takes in the word, or brings back the selected words when it was cancelled. */
  private stopComposing(word?: string): void {
    const { composed } = this;
    if (composed === undefined) return;
    this.composed = undefined;
    if (word === "") {
      this.lines.forget(composed.from.blockId);
      this.show(composed.before);
      this.listeners.onComposing(false);
      for (const work of this.afterCompose.splice(0)) work();
      return;
    }
    if (!isCollapsed(composed.before.selection)) this.history.add(composed.before);
    this.takeTypedText(isCollapsed(composed.before.selection));
    const { focus } = this.state.selection;
    this.lines.forget(focus.blockId);
    const hasFormat = Object.keys(composed.format).length > 0;
    this.show(
      hasFormat
        ? formatTyped(this.state, composed.from, composed.format)
        : { ...this.state, selection: caretAt(focus) },
    );
    if (hasFormat) this.listeners.onChange(this.state.blocks);
    this.listeners.onComposing(false);
    for (const work of this.afterCompose.splice(0)) work();
  }

  private takeKey(event: KeyboardEvent): void {
    if (event.isComposing || !this.root.isContentEditable) return;
    const item = event.target === this.root ? undefined : readItemAt(event.target);
    if (item !== undefined) {
      return handleItemKey(event, item, {
        onFocus: () => this.focus(),
        onOpenItem: this.listeners.onOpenItem,
      });
    }
    if (event.key === "Escape") return this.root.blur();
    const step = readHistoryKey(event);
    this.readSelection();
    const next = step === undefined ? applyNoteKey(this.state, event) : undefined;
    if (step === undefined && next === undefined) return;
    event.preventDefault();
    if (step !== undefined) this.moveInHistory(step);
    else if (next !== this.state) this.change(next);
  }

  private pressMouse(event: MouseEvent): void {
    if (event.button !== 0) return;
    this.isSelecting = true;
    this.listeners.onSelect(undefined);
    if ((event.target as Element).closest(".note-tick, .note-item, figure") !== null) {
      event.preventDefault();
    }
  }

  private click(event: MouseEvent): void {
    handleNoteClick(event, this.root, this.state, {
      onChange: (next) => this.change(next),
      onSelect: (next) => this.select(next),
      onOpenItem: this.listeners.onOpenItem,
    });
  }

  private select(state: NoteState): void {
    this.state = state;
    showSelection(this.root, state.selection);
    this.markSelection();
  }

  private copy(event: ClipboardEvent): void {
    this.readSelection();
    const isCopied = copySelected(event, this.state, this.noteId);
    if (isCopied && event.type === "cut") this.change(deleteSelected(this.state));
  }

  private paste(event: ClipboardEvent): void {
    event.preventDefault();
    this.readSelection();
    if (event.clipboardData === null) return;
    const files = readPastedFiles(event.clipboardData);
    if (files.length > 0) this.listeners.onFiles(files);
    else this.change(pasteInto(this.state, event.clipboardData, this.noteId));
  }
}
