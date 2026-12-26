import { openExternalLink } from "../desktopHost.ts";
import { selectWhole } from "./noteDeletion.ts";
import { findLine, toNotePoint } from "./noteDom.ts";
import { toggleTick } from "./noteFormatting.ts";
import { type NoteItemPlace, readItemLink } from "./noteItemLinks.ts";
import { endOf, isCollapsed, isWholeBlock, type NoteState, startOf } from "./noteState.ts";

/** Reads the mail, chat or event that something on the page is the name of. */
export function readItemAt(target: EventTarget | null): NoteItemPlace | undefined {
  const item = target instanceof Element ? target.closest<HTMLElement>(".note-item") : null;
  return readItemLink(item?.dataset["itemLink"]);
}

/** Works the button of a mail, chat or event that has the focus. */
export function handleItemKey(
  event: KeyboardEvent,
  item: NoteItemPlace,
  actions: { readonly onFocus: () => void; readonly onOpenItem: (place: NoteItemPlace) => void },
): void {
  if (event.key === "Escape") actions.onFocus();
  if (event.key !== "Enter") return;
  event.preventDefault();
  actions.onOpenItem(item);
}

/** Opens the link that was clicked, if any. */
function openClickedLink(event: MouseEvent): void {
  const link = event.target instanceof Element ? event.target.closest("a") : null;
  if (link === null || link.href === "") return;
  event.preventDefault();
  openExternalLink(link.href);
}

/** Handles clicks inside the note body: ticks, item chips, whole blocks, triple-click, and links. */
export function handleNoteClick(
  event: MouseEvent,
  root: HTMLElement,
  state: NoteState,
  actions: {
    readonly onChange: (next: NoteState) => void;
    readonly onSelect: (next: NoteState) => void;
    readonly onOpenItem: (place: NoteItemPlace) => void;
  },
): void {
  const place = readItemAt(event.target);
  if (place !== undefined) return actions.onOpenItem(place);
  const target = event.target as Element;
  const id = findLine(root, target)?.dataset["id"];
  const block = state.blocks.find((candidate) => candidate.id === id);
  if (block === undefined) return;
  if (target.closest(".note-tick") !== null) {
    if (root.isContentEditable) actions.onChange(toggleTick(state, block.id));
  } else if (isWholeBlock(block)) actions.onSelect(selectWhole(state, block));
  else if (event.detail === 3 && block.kind !== "table") {
    actions.onSelect({ ...state, selection: { anchor: startOf(block), focus: endOf(block) } });
  } else if (isCollapsed(state.selection)) openClickedLink(event);
}

/** Takes the files that are dropped, and finds the place in the text they are dropped on. */
export function readDrop(event: DragEvent, root: HTMLElement, state: NoteState) {
  event.preventDefault();
  const place = document.caretPositionFromPoint(event.clientX, event.clientY);
  const files = [...(event.dataTransfer?.files ?? [])];
  const point =
    place === null
      ? undefined
      : toNotePoint(root, state.blocks, { node: place.offsetNode, offset: place.offset });
  return { files, point };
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
