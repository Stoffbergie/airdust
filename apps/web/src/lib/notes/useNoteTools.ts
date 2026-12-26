import { type RefObject, useCallback, useEffect, useRef, useState } from "react";

import { type AddRequest, readAddRequest } from "./noteAdding.ts";
import { findShownRange } from "./noteDom.ts";
import { describeLook, type SelectedLook } from "./noteLook.ts";
import { isCollapsed, type NoteState } from "./noteState.ts";

/** What is offered next to the text now, and the part of the text it is for. */
export type NoteTools =
  | { readonly type: "look"; readonly look: SelectedLook; readonly range: Range }
  | { readonly type: "add"; readonly words: string; readonly range: Range };

function nameRequest({ selection }: AddRequest): string {
  return `${selection.anchor.blockId}:${String(selection.anchor.offset)}`;
}

/** Works out what to offer for what is selected now. */
function readTools(
  root: HTMLElement | null,
  state: NoteState,
  request: AddRequest | undefined,
): NoteTools | undefined {
  const range =
    root === null ? undefined : findShownRange(root, request?.selection ?? state.selection);
  if (range === undefined) return undefined;
  if (request !== undefined) return { type: "add", words: request.words, range };
  const look = describeLook(state);
  return look === undefined ? undefined : { type: "look", look, range };
}

/** Follows which tools to show while someone selects text or types a slash. */
export function useNoteTools(rootRef: RefObject<HTMLElement | null>) {
  const [tools, setTools] = useState<NoteTools>();
  const shownRequest = useRef<string>(undefined);
  const closedRequest = useRef<string>(undefined);
  const frameRef = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frameRef.current), []);
  const follow = useCallback(
    (state: NoteState | undefined) => {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = 0;
      const request = state === undefined ? undefined : readAddRequest(state);
      const name = request === undefined ? undefined : nameRequest(request);
      shownRequest.current = name;
      const isClosed = name !== undefined && name === closedRequest.current;
      if (!isClosed) closedRequest.current = undefined;
      const isShown = state !== undefined && !isClosed;
      if (!isShown || (request === undefined && isCollapsed(state.selection))) {
        setTools(undefined);
        return;
      }
      if (request !== undefined) {
        setTools(readTools(rootRef.current, state, request));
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
    closedRequest.current = shownRequest.current;
    setTools(undefined);
  }, []);
  return { tools, follow, close };
}
