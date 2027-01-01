import { type RefObject, useCallback, useEffect, useRef, useState } from "react";

import { type AddRequest, readAddRequest } from "../insert/noteAdding.ts";
import { type ItemAnchor, readItemRequest } from "../insert/noteItemAdding.ts";
import { isCollapsed, type NoteState } from "../noteState.ts";
import { findShownRange } from "./noteDom.ts";
import { describeLook, type SelectedLook } from "./noteLook.ts";

/** What is offered next to the text now, and the part of the text it is for. */
export type NoteTools =
  | { readonly type: "look"; readonly look: SelectedLook; readonly range: Range }
  | { readonly type: "add"; readonly words: string; readonly range: Range }
  | {
      readonly type: "item";
      readonly words: string;
      readonly range: Range;
      readonly anchor: ItemAnchor;
    };

function nameRequest({ selection }: AddRequest): string {
  return `${selection.anchor.blockId}:${String(selection.anchor.offset)}`;
}

function anchorOf({ selection }: AddRequest): ItemAnchor {
  return { blockId: selection.anchor.blockId, offset: selection.anchor.offset };
}

/** Works out what to offer for what is selected now. */
function readTools(
  root: HTMLElement | null,
  state: NoteState,
  request: AddRequest | undefined,
  itemAnchor?: ItemAnchor,
): NoteTools | undefined {
  const range =
    root === null ? undefined : findShownRange(root, request?.selection ?? state.selection);
  if (range === undefined) return undefined;
  if (request !== undefined) {
    return itemAnchor === undefined
      ? { type: "add", words: request.words, range }
      : { type: "item", words: request.words, range, anchor: itemAnchor };
  }
  const look = describeLook(state);
  return look === undefined ? undefined : { type: "look", look, range };
}

function matchRequest(
  state: NoteState,
  activeAnchor: ItemAnchor | undefined,
): {
  readonly request: AddRequest | undefined;
  readonly itemAnchor: ItemAnchor | undefined;
} {
  const itemMatch = activeAnchor === undefined ? undefined : readItemRequest(state, activeAnchor);
  if (itemMatch !== undefined) return { request: itemMatch, itemAnchor: activeAnchor };
  return { request: readAddRequest(state), itemAnchor: undefined };
}

/** Follows which tools to show while someone selects text or types a slash. */
export function useNoteTools(rootRef: RefObject<HTMLElement | null>) {
  const [tools, setTools] = useState<NoteTools>();
  const shown = useRef<{ readonly name: string; readonly anchor: ItemAnchor }>(undefined);
  const closedRequest = useRef<string>(undefined);
  const itemAnchor = useRef<ItemAnchor>(undefined);
  const frameRef = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frameRef.current), []);
  const follow = useCallback(
    (state: NoteState | undefined) => {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = 0;
      if (state === undefined) {
        shown.current = undefined;
        setTools(undefined);
        return;
      }
      const matched = matchRequest(state, itemAnchor.current);
      itemAnchor.current = matched.itemAnchor;
      const request = matched.request;
      const name = request === undefined ? undefined : nameRequest(request);
      shown.current =
        request === undefined || name === undefined
          ? undefined
          : { name, anchor: anchorOf(request) };
      const isClosed = name !== undefined && name === closedRequest.current;
      if (!isClosed) closedRequest.current = undefined;
      if (isClosed || (request === undefined && isCollapsed(state.selection))) {
        setTools(undefined);
        return;
      }
      if (request !== undefined) {
        setTools(readTools(rootRef.current, state, request, matched.itemAnchor));
        return;
      }
      frameRef.current = requestAnimationFrame(() => {
        frameRef.current = 0;
        setTools(readTools(rootRef.current, state, undefined));
      });
    },
    [rootRef],
  );
  /** Keeps the list away until another slash is typed. */
  const close = useCallback(() => {
    cancelAnimationFrame(frameRef.current);
    frameRef.current = 0;
    closedRequest.current = shown.current?.name;
    itemAnchor.current = undefined;
    setTools(undefined);
  }, []);
  /** Offers mail, chats and events for this slash from now on. */
  const askForItem = useCallback(() => {
    const anchor = shown.current?.anchor;
    itemAnchor.current = anchor;
    if (anchor === undefined) return;
    setTools((current) =>
      current?.type === "add" ? { type: "item", words: "", range: current.range, anchor } : current,
    );
  }, []);
  return { tools, follow, close, askForItem };
}
