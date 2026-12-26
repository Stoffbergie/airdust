import { type RefObject, useRef } from "react";

import type { WrittenSpan } from "@airdust/contracts";

import { insertWritten, keepSelection } from "./writtenEditing.ts";

/** Holds the cursor of a text box while something opened from its bar has the keyboard. */
export function useKeptSelection(boxRef: RefObject<HTMLElement | null>) {
  const selectionRef = useRef<ReturnType<typeof keepSelection>>(undefined);
  return {
    /** Remembers the cursor and returns the selected words. */
    keep: (): string => {
      selectionRef.current = keepSelection(boxRef.current);
      return selectionRef.current.text;
    },
    /** Puts the cursor back and returns the box, for whatever closes to give it the keyboard. */
    returnToText: (): HTMLElement | null => {
      selectionRef.current?.restore();
      return boxRef.current;
    },
    /** Writes where the cursor was, in place of the selected words. */
    write: (span: WrittenSpan): void => {
      selectionRef.current?.restore();
      insertWritten(boxRef.current, [{ kind: "text", spans: [span] }]);
      selectionRef.current = undefined;
    },
  };
}
