import type { NoteLinkTarget } from "@airdust/contracts";
import { writeItemLink } from "@airdust/shared/links/itemLink";

import { insertSpans } from "../editor/noteTyping.ts";
import { readCharacters, sliceSpans } from "../editor/spanEdits.ts";
import { deleteSelected } from "../noteDeletion.ts";
import { isCollapsed, isTextLine, type NoteState } from "../noteState.ts";
import { type AddRequest, readAddRequest } from "./noteAdding.ts";
import { isItemSpan } from "./noteItemLinks.ts";

const MAX_ITEM_WORDS = 80;

/** The slash that opened the mail, chat and event picker. */
export interface ItemAnchor {
  readonly blockId: string;
  readonly offset: number;
}

/** Reads the words typed after the slash that opened the mail, chat and event picker. */
export function readItemRequest(
  { blocks, selection }: NoteState,
  anchor: ItemAnchor,
): AddRequest | undefined {
  const { focus } = selection;
  if (!isCollapsed(selection) || focus.blockId !== anchor.blockId || focus.cell !== undefined) {
    return undefined;
  }
  const block = blocks.find((candidate) => candidate.id === anchor.blockId);
  if (block === undefined || !isTextLine(block) || block.kind === "code") return undefined;
  if (focus.offset <= anchor.offset || focus.offset - anchor.offset - 1 > MAX_ITEM_WORDS) {
    return undefined;
  }
  const rangeSpans = sliceSpans(block.spans, anchor.offset, focus.offset);
  if (rangeSpans.some(isItemSpan)) return undefined;
  const text = readCharacters(rangeSpans);
  if (!text.startsWith("/") || text.includes("\n")) return undefined;
  return {
    words: text.slice(1).replaceAll("\u00a0", " "),
    selection: { anchor: { blockId: anchor.blockId, offset: anchor.offset }, focus },
  };
}

/** Takes away what was typed after the slash, to type the name of a mail, chat or event there. */
export function startItem(state: NoteState): NoteState {
  const request = readAddRequest(state);
  if (request === undefined || request.words === "") return state;
  const { anchor, focus } = request.selection;
  const selection = { anchor: { ...anchor, offset: anchor.offset + 1 }, focus };
  return deleteSelected({ ...state, selection });
}

/** Puts a mail, chat or event where the slash was, with a space to type on after it. */
export function addItem(
  state: NoteState,
  { name, ...place }: NoteLinkTarget,
  anchor?: ItemAnchor,
): NoteState {
  const request = anchor === undefined ? readAddRequest(state) : readItemRequest(state, anchor);
  const withoutRequest =
    request === undefined ? state : deleteSelected({ ...state, selection: request.selection });
  const label = name.trim() || "(No subject)";
  const item = { text: label, href: writeItemLink(place) };
  return insertSpans(withoutRequest, [item, { text: " " }]);
}
