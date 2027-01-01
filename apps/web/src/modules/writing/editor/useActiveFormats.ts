import { type RefObject, useEffect, useState } from "react";

import { readActiveFormats, selectionIn, TEXT_FORMATS, type TextFormat } from "./writtenEditing.ts";

/** Turning a format on for what is typed next changes neither the text nor what is selected. */
const CHANGES = ["selectionchange", "beforeinput", "input", "click"];

/** Follows which formats the text at the cursor of a text box has, at most once per frame. */
export function useActiveFormats(
  boxRef: RefObject<HTMLElement | null>,
): Readonly<Record<TextFormat, boolean>> {
  const [names, setNames] = useState("");
  useEffect(() => {
    let frame = 0;
    const onChange = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setNames(readActiveFormats(boxRef.current).join(" ")));
    };
    CHANGES.forEach((name) => document.addEventListener(name, onChange));
    return () => {
      cancelAnimationFrame(frame);
      CHANGES.forEach((name) => document.removeEventListener(name, onChange));
    };
  }, [boxRef]);
  const active = names.split(" ");
  const entries = TEXT_FORMATS.map((format) => [format, active.includes(format)]);
  return Object.fromEntries(entries) as Record<TextFormat, boolean>;
}

/**
 * Follows whether some text of a box is selected. It stays as it was while the keyboard is
 * elsewhere, such as in the panel that adds a link to that text.
 */
export function useHasSelectedText(boxRef: RefObject<HTMLElement | null>): boolean {
  const [hasSelected, setHasSelected] = useState(false);
  useEffect(() => {
    const onChange = () => {
      const box = boxRef.current;
      if (box === null || document.activeElement !== box) return;
      setHasSelected(selectionIn(box)?.collapsed === false);
    };
    document.addEventListener("selectionchange", onChange);
    return () => document.removeEventListener("selectionchange", onChange);
  }, [boxRef]);
  return hasSelected;
}
