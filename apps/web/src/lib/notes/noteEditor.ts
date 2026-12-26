import type { NoteBlock, NoteSpan } from "@airdust/contracts";

import { openExternalLink } from "../desktopHost.ts";
import { copyBlocks, pasteInto } from "./noteClipboard.ts";
import { deleteSelected, selectWhole } from "./noteDeletion.ts";
import {
  findLine,
  findTextHolder,
  isBeforeTick,
  readInputTarget,
  readSpansFromPage,
  showSelection,
  toNotePoint,
} from "./noteDom.ts";
import { changeSelectedSpans, toggleTick } from "./noteFormatting.ts";
import { NoteHistory } from "./noteHistory.ts";
import { applyNoteInput, applyNoteKey, FORMAT_INPUTS, readHistoryKey } from "./noteInput.ts";
import { NoteLines } from "./noteLines.ts";
import { isSameText, type MergedText } from "./noteMerge.ts";
import { takeSelected } from "./notePieces.ts";
import {
  caretAt,
  describePlace,
  endOf,
  isCollapsed,
  isSamePoint,
  isWholeBlock,
  keepSelection,
  type NotePoint,
  type NoteState,
  openState,
  readRange,
  startOf,
  withLastLine,
  withTypedLine,
  withoutLastLines,
  writeSpansAt,
} from "./noteState.ts";
import { readFormatBefore } from "./noteTyping.ts";

interface NoteEditorListeners {
  readonly onChange: (blocks: ReadonlyArray<NoteBlock>) => void;
  /** Tells when a word begins that takes several keys, and when it is done. */
  readonly onComposing: (isComposing: boolean) => void;
}

/**
 * The text of a note that can be edited on the page. The browser only types letters inside a line.
 * Everything else is worked out here, so the page always shows exactly what is saved.
 */
export class NoteEditor {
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

  constructor(
    root: HTMLElement,
    note: { readonly id: string; readonly blocks: ReadonlyArray<NoteBlock> },
    listeners: NoteEditorListeners,
  ) {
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
    root.addEventListener("drop", (event) => event.preventDefault(), { signal });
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

  /** Shows text that another window changed, with the caret in the same words as before. */
  replaceText({ blocks, newIds }: MergedText): void {
    const shown = withoutLastLines(this.state.blocks);
    if (isSameText({ title: "", blocks }, { title: "", blocks: shown })) return;
    const lines = withTypedLine(this.state, blocks);
    this.history.clear();
    this.show({ blocks: lines, selection: keepSelection(lines, this.state.selection, newIds) });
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

  private readPagePoint(node: Node | null, offset: number): NotePoint | undefined {
    if (node === null || !this.root.contains(node)) return undefined;
    return toNotePoint(this.root, this.state.blocks, { node, offset });
  }

  private readSelection(): void {
    const selected = document.getSelection();
    if (this.composed !== undefined || selected === null) return;
    const anchor = this.readPagePoint(selected.anchorNode, selected.anchorOffset);
    const focus = this.readPagePoint(selected.focusNode, selected.focusOffset);
    if (anchor === undefined || focus === undefined) return;
    if (
      selected.isCollapsed &&
      isBeforeTick({ node: selected.focusNode!, offset: selected.focusOffset })
    ) {
      showSelection(this.root, { anchor, focus });
    }
    const { selection } = this.state;
    if (isSamePoint(anchor, selection.anchor) && isSamePoint(focus, selection.focus)) return;
    this.nextFormat = {};
    this.history.endTyping();
    this.state = { ...this.state, selection: { anchor, focus } };
    this.markSelection();
  }

  private markSelection(): void {
    const { blocks, selection } = this.state;
    const range = readRange(this.state);
    if (range === undefined) return;
    const lines = blocks.slice(range.first, range.last + 1);
    const isEmptyLine = lines[0]?.kind === "text" && lines[0].spans.length === 0;
    const current = isCollapsed(selection) && isEmptyLine ? lines[0]?.id : undefined;
    const pictures = isCollapsed(selection) ? [] : lines.filter(isWholeBlock);
    this.lines.mark(current, new Set(pictures.map((block) => block.id)));
  }

  /** Letters inside a word go straight onto the page, which keeps typing and spelling marks fast. */
  private canBrowserType(event: InputEvent): boolean {
    const [target] = event.getTargetRanges();
    const node = target?.startContainer;
    if (event.inputType !== "insertText" || !(node instanceof Text) || !target?.collapsed) {
      return false;
    }
    const before = node.data[target.startOffset - 1];
    if (before === undefined || before === "\n" || event.data === " " || event.data === null) {
      return false;
    }
    const isAtLinkEnd =
      target.startOffset === node.length && node.parentElement?.closest("a") !== null;
    return !isAtLinkEnd && Object.keys(this.nextFormat).length === 0;
  }

  /** Turns a format on or off for the next words, when no words are selected to put it on. */
  private pickNextFormat(inputType: string): boolean {
    const format = FORMAT_INPUTS.get(inputType);
    const { blocks, selection } = this.state;
    if (format === undefined || !isCollapsed(selection)) return false;
    const current = { ...readFormatBefore(blocks, selection.focus), ...this.nextFormat };
    this.nextFormat = { ...this.nextFormat, [format]: current[format] !== true };
    return true;
  }

  private takeInput(event: InputEvent): void {
    if (this.composed !== undefined || event.inputType === "insertCompositionText") return;
    this.readSelection();
    if (this.canBrowserType(event)) return;
    event.preventDefault();
    if (event.inputType === "historyUndo") return this.moveInHistory("undo");
    if (event.inputType === "historyRedo") return this.moveInHistory("redo");
    if (this.pickNextFormat(event.inputType)) return;
    const next = applyNoteInput(this.state, {
      type: event.inputType,
      text: event.data ?? event.dataTransfer?.getData("text/plain") ?? "",
      target: readInputTarget(this.root, this.state.blocks, event),
      format: this.nextFormat,
    });
    const isTyping = event.inputType === "insertText" || event.inputType.startsWith("delete");
    const isTypingOn = isTyping && isCollapsed(this.state.selection);
    const place = describePlace(this.state.selection.focus);
    this.change(next, isTypingOn ? `${event.inputType.slice(0, 6)}:${place}` : "");
  }

  /** Takes in what the browser typed on the page. */
  private takeTypedText(recordHistory = true): void {
    if (this.composed !== undefined) return;
    const selected = document.getSelection();
    const point = this.readPagePoint(selected?.focusNode ?? null, selected?.focusOffset ?? 0);
    const holder = point === undefined ? undefined : findTextHolder(this.root, point);
    const block = this.state.blocks.find((candidate) => candidate.id === point?.blockId);
    if (point === undefined || holder === undefined || block === undefined) return;
    const typed = writeSpansAt(block, point, readSpansFromPage(holder));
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
      return;
    }
    if (!isCollapsed(composed.before.selection)) this.history.add(composed.before);
    this.takeTypedText(isCollapsed(composed.before.selection));
    const { focus } = this.state.selection;
    this.lines.forget(focus.blockId);
    const typed = { ...this.state, selection: { anchor: composed.from, focus } };
    const hasFormat = Object.keys(composed.format).length > 0;
    const formatted = hasFormat
      ? changeSelectedSpans(typed, (span) => ({ ...span, ...composed.format }))
      : typed;
    this.show({ ...formatted, selection: caretAt(focus) });
    if (hasFormat) this.listeners.onChange(this.state.blocks);
    this.listeners.onComposing(false);
  }

  private takeKey(event: KeyboardEvent): void {
    if (event.isComposing || !this.root.isContentEditable) return;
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
    if ((event.target as Element).closest(".note-tick, figure") !== null) event.preventDefault();
  }

  private click(event: MouseEvent): void {
    const target = event.target as Element;
    const id = findLine(this.root, target)?.dataset["id"];
    const block = this.state.blocks.find((candidate) => candidate.id === id);
    if (block === undefined) return;
    if (target.closest(".note-tick") !== null) {
      if (this.root.isContentEditable) this.change(toggleTick(this.state, block.id));
    } else if (isWholeBlock(block)) this.select(selectWhole(this.state, block));
    else if (event.detail === 3 && block.kind !== "table") {
      this.select({ ...this.state, selection: { anchor: startOf(block), focus: endOf(block) } });
    } else this.openLink(event, target.closest("a"));
  }

  private openLink(event: MouseEvent, link: HTMLAnchorElement | null): void {
    if (link === null || link.href === "" || !isCollapsed(this.state.selection)) return;
    event.preventDefault();
    openExternalLink(link.href);
  }

  private select(state: NoteState): void {
    this.state = state;
    showSelection(this.root, state.selection);
    this.markSelection();
  }

  private copy(event: ClipboardEvent): void {
    this.readSelection();
    const taken = takeSelected(this.state);
    if (taken.length === 0 || event.clipboardData === null) return;
    event.preventDefault();
    copyBlocks(event.clipboardData, taken);
    if (event.type === "cut") this.change(deleteSelected(this.state));
  }

  private paste(event: ClipboardEvent): void {
    event.preventDefault();
    this.readSelection();
    if (event.clipboardData === null) return;
    this.change(pasteInto(this.state, event.clipboardData));
  }
}
