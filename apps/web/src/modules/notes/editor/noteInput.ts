import type { NoteSpan } from "@airdust/contracts";

import {
  deleteLineEnd,
  deleteLineStart,
  deleteSelected,
  indentLines,
  selectWhole,
} from "../noteDeletion.ts";
import { stepLines } from "../noteMoving.ts";
import {
  describePlace,
  isCollapsed,
  isListKind,
  isWholeBlock,
  type NoteSelection,
  type NoteState,
  readRange,
} from "../noteState.ts";
import { moveToCell, toggleSelectedFormat, toggleTick } from "./noteFormatting.ts";
import { applyLineShortcut, breakLine, insertText, readFormatBefore } from "./noteTyping.ts";
import type { SpanFormat } from "./spanEdits.ts";

/** The formats a browser knows keys for, such as ⌘B. */
const FORMAT_INPUTS: ReadonlyMap<string, SpanFormat> = new Map([
  ["formatBold", "bold"],
  ["formatItalic", "italic"],
  ["formatUnderline", "underline"],
  ["formatStrikeThrough", "strike"],
]);

/** The keys that move a line in Apple Notes, together with ⌃⌘. */
const LINE_STEPS: Readonly<Record<string, 1 | -1 | undefined>> = { ArrowUp: -1, ArrowDown: 1 };

/** Turns a format on or off for the next words, when no words are selected to put it on. */
export function pickNextFormat(
  { blocks, selection }: NoteState,
  inputType: string,
  picked: Partial<NoteSpan>,
): Partial<NoteSpan> | undefined {
  const format = FORMAT_INPUTS.get(inputType);
  if (format === undefined || !isCollapsed(selection)) return undefined;
  const current = { ...readFormatBefore(blocks, selection.focus), ...picked };
  return { ...picked, [format]: current[format] !== true };
}

/** What a key asks for, in the words of the browser's `beforeinput` event. */
export interface NoteInput {
  readonly type: string;
  readonly text: string;
  /** What the browser would replace or delete. */
  readonly target: NoteSelection | undefined;
  /** Formats picked for the next words. */
  readonly format: Partial<NoteSpan>;
}

function isInOneLine({ anchor, focus }: NoteSelection): boolean {
  return (
    anchor.blockId === focus.blockId &&
    anchor.cell?.row === focus.cell?.row &&
    anchor.cell?.column === focus.cell?.column
  );
}

function deleteInput(state: NoteState, { type, target }: NoteInput): NoteState | undefined {
  if (!isCollapsed(state.selection)) return deleteSelected(state);
  const index = readRange(state)?.first;
  if (index === undefined) return undefined;
  const block = state.blocks[index]!;
  if (isWholeBlock(block)) return selectWhole(state, block);
  if (target !== undefined && isInOneLine(target) && !isCollapsed(target)) {
    return deleteSelected({ ...state, selection: target });
  }
  return type.includes("Forward") ? deleteLineEnd(state, index) : deleteLineStart(state, index);
}

function typeInput(state: NoteState, { text, target, format }: NoteInput): NoteState | undefined {
  if (text === "") return undefined;
  if (text === " " && isCollapsed(state.selection)) {
    const changed = applyLineShortcut(state);
    if (changed !== undefined) return changed;
  }
  const isReplacing = target !== undefined && isCollapsed(state.selection);
  return insertText(isReplacing ? { ...state, selection: target } : state, text, format);
}

/** Works out what a key changes, or returns undefined when it changes nothing. */
export function applyNoteInput(state: NoteState, input: NoteInput): NoteState | undefined {
  const { type } = input;
  if (type.startsWith("delete")) return deleteInput(state, input);
  if (type === "insertText" || type === "insertReplacementText") return typeInput(state, input);
  if (type === "insertParagraph") return breakLine(state);
  if (type === "insertLineBreak") return insertText(state, "\n");
  const format = FORMAT_INPUTS.get(type);
  return format === undefined ? undefined : toggleSelectedFormat(state, format);
}

function pressTab(state: NoteState, isBack: boolean): NoteState | undefined {
  const { focus } = state.selection;
  const block = state.blocks.find((candidate) => candidate.id === focus.blockId);
  if (block === undefined) return undefined;
  const step = isBack ? -1 : 1;
  if (block.kind === "table") return moveToCell(state, step);
  if (block.kind === "code") return isBack ? undefined : insertText(state, "\t");
  return isListKind(block.kind) ? indentLines(state, step) : undefined;
}

/** Works out what a key changes that the browser has no `beforeinput` for. */
export function applyNoteKey(state: NoteState, event: KeyboardEvent): NoteState | undefined {
  if (event.altKey) return undefined;
  const step = LINE_STEPS[event.key];
  if (step !== undefined && event.metaKey && event.ctrlKey) return stepLines(state, step);
  const hasModifier = event.metaKey || event.ctrlKey;
  if (event.key === "Tab" && !hasModifier) return pressTab(state, event.shiftKey);
  if (event.key !== "Enter" || !hasModifier) return undefined;
  const { blockId } = state.selection.focus;
  const isTick = state.blocks.some((block) => block.id === blockId && block.kind === "check");
  return isTick ? toggleTick(state, blockId) : undefined;
}

/** Tells whether a key asks to undo or redo. */
export function readHistoryKey(event: KeyboardEvent): "undo" | "redo" | undefined {
  if (event.altKey || !(event.metaKey || event.ctrlKey)) return undefined;
  const key = event.key.toLowerCase();
  if (key === "z") return event.shiftKey ? "redo" : "undo";
  return key === "y" && event.ctrlKey ? "redo" : undefined;
}

/** Names the typing burst when collapsing sequential single-line typing into one undo step. */
export function describeTypingBurst(state: NoteState, inputType: string): string {
  const isTyping = inputType === "insertText" || inputType.startsWith("delete");
  if (!isTyping || !isCollapsed(state.selection)) return "";
  return `${inputType.slice(0, 6)}:${describePlace(state.selection.focus)}`;
}

/**
 * Tells whether the browser can put typed letters on the page by itself, which keeps typing and
 * spelling marks fast. That is so inside a word, when no other format was picked.
 */
export function isPlainTyping(event: InputEvent, format: Partial<NoteSpan>): boolean {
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
  return !isAtLinkEnd && Object.keys(format).length === 0;
}
