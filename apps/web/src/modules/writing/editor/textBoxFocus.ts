import { hasContent } from "../drafts/draftText.ts";
import { readWrittenDom } from "./writtenDom.ts";

/** The box or field that has the keyboard. */
export function findFocusedTextBox(): HTMLElement | undefined {
  const focused = document.activeElement;
  if (!(focused instanceof HTMLElement)) return undefined;
  return focused.isContentEditable || focused.matches("input, textarea") ? focused : undefined;
}

export function isInTextBox(): boolean {
  return findFocusedTextBox() !== undefined;
}

/** Puts the keyboard in a box, unless the person is in another one by now. */
export function focusUnlessTyping(box: HTMLElement | null): void {
  if (!isInTextBox()) box?.focus();
}

/** Leaves a box where nothing was written, so that what was asked for in it gets the keyboard. */
export function leaveEmptyBox(box: Element | null): void {
  const focused = findFocusedTextBox();
  if (focused === undefined || focused !== box || hasContent(readWrittenDom(focused))) return;
  focused.blur();
}
