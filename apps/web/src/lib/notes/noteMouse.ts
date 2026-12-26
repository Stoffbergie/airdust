import { openExternalLink } from "../desktopHost.ts";
import { selectWhole } from "./noteDeletion.ts";
import { findLine } from "./noteDom.ts";
import { toggleTick } from "./noteFormatting.ts";
import { endOf, isCollapsed, isWholeBlock, type NoteState, startOf } from "./noteState.ts";

/** Applies a click in the editor: toggles checkboxes, selects figures/lines, or opens links. */
export function handleEditorClick(
  root: HTMLElement,
  state: NoteState,
  event: MouseEvent,
): { readonly change?: NoteState; readonly select?: NoteState } | undefined {
  const target = event.target as Element;
  const id = findLine(root, target)?.dataset["id"];
  const block = state.blocks.find((candidate) => candidate.id === id);
  if (block === undefined) return undefined;
  if (target.closest(".note-tick") !== null) {
    return root.isContentEditable ? { change: toggleTick(state, block.id) } : undefined;
  }
  if (isWholeBlock(block)) return { select: selectWhole(state, block) };
  if (event.detail === 3 && block.kind !== "table") {
    return { select: { ...state, selection: { anchor: startOf(block), focus: endOf(block) } } };
  }
  if (isCollapsed(state.selection)) openClickedLink(event);
  return undefined;
}

/** Opens the link that was clicked, if any. */
function openClickedLink(event: MouseEvent): void {
  const link = event.target instanceof Element ? event.target.closest("a") : null;
  if (link === null || link.href === "") return;
  event.preventDefault();
  openExternalLink(link.href);
}

/** Takes the files that are dropped, and finds the place in the text they are dropped on. */
export function readDrop(event: DragEvent) {
  event.preventDefault();
  const place = document.caretPositionFromPoint(event.clientX, event.clientY);
  return {
    files: [...(event.dataTransfer?.files ?? [])],
    node: place?.offsetNode ?? null,
    offset: place?.offset ?? 0,
  };
}

/** Marks the parts of a page that do something with the selected text and must not end it. */
export const NOTE_TOOLS_ATTRIBUTE = "data-note-tools";

/** Whether this is one of the tools for the selected text, or in a menu that one of them opened. */
export function isInNoteTools(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest(`[${NOTE_TOOLS_ATTRIBUTE}]`) !== null) return true;
  const openTool = document.querySelector(`[${NOTE_TOOLS_ATTRIBUTE}] [aria-expanded="true"]`);
  return openTool !== null && target.closest('[role="menu"]') !== null;
}

/** Calls back when the focus went from the tools to somewhere that is not the text either. */
export function noticeLeavingTools(onLeave: () => void): void {
  requestAnimationFrame(() => {
    const focused = document.activeElement;
    const isInText = focused instanceof Element && focused.closest(".note-body") !== null;
    if (document.hasFocus() && !isInText && !isInNoteTools(focused)) onLeave();
  });
}
