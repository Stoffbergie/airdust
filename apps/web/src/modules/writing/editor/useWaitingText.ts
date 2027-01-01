import { type KeyboardEvent, type RefObject, useCallback, useId, useState } from "react";

import type { WrittenText } from "@airdust/contracts";
import { isPlainWritten, readPlainText } from "@airdust/shared/writing/writtenText";

import { toDraftText } from "../drafts/draftText.ts";
import type { SuggestedReply } from "./useSuggestedReply.ts";
import { insertWritten, isCursorAtEnd, moveCursorToEnd } from "./writtenEditing.ts";

/** The part of a suggested reply that is not typed yet, shown behind the cursor. */
export interface WaitingText {
  readonly typed: string;
  readonly rest: string;
  /** False when the box is too narrow for it, as nobody should take what they cannot read. */
  readonly isShown: boolean;
  readonly id: string;
  /** The id, for as long as it is shown. */
  readonly describedBy: string | undefined;
  readonly measure: (line: HTMLElement | null) => (() => void) | undefined;
  readonly onTake: () => void;
  /** Uses a key for it. Tells whether it did, so that it does nothing else. */
  readonly takeKey: (event: KeyboardEvent) => boolean;
}

/** Lets Tab write a suggested reply, and typing the same words go on with it. */
export function useWaitingText(
  boxRef: RefObject<HTMLElement | null>,
  written: WrittenText,
  suggestion: SuggestedReply | undefined,
): WaitingText | undefined {
  const id = useId();
  const [isShown, setIsShown] = useState(false);
  const measure = useCallback((line: HTMLElement | null) => {
    if (line === null) return undefined;
    const check = () => setIsShown(line.clientWidth > 0 && line.scrollWidth <= line.clientWidth);
    check();
    const observer = new ResizeObserver(check);
    observer.observe(line);
    return () => observer.disconnect();
  }, []);
  const typed = toDraftText(written).text;
  if (suggestion === undefined || !isPlainWritten(written)) return undefined;
  if (typed === suggestion.text || !suggestion.text.startsWith(typed)) return undefined;
  const rest = suggestion.text.slice(typed.length);
  const onTake = () => {
    const box = boxRef.current;
    if (box === null) return;
    box.focus();
    if (typed === "") window.getSelection()?.selectAllChildren(box);
    else moveCursorToEnd(box);
    insertWritten(box, readPlainText(rest));
  };
  const takeKey = (event: KeyboardEvent): boolean => {
    const hasModifier = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
    if (!isShown || hasModifier) return false;
    const isTaken =
      event.key === "Tab" || (event.key === "ArrowRight" && isCursorAtEnd(boxRef.current));
    if (!isTaken && event.key !== "Escape") return false;
    event.preventDefault();
    event.stopPropagation();
    if (isTaken) onTake();
    else suggestion.onPutAway();
    return true;
  };
  const describedBy = isShown ? id : undefined;
  return { typed, rest, isShown, id, describedBy, measure, onTake, takeKey };
}
