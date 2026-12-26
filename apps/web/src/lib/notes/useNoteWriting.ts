import { type RefObject, useLayoutEffect, useRef, useState } from "react";

import type { NoteDocument } from "@airdust/contracts";

import type { SaveProblem } from "./noteSaver.ts";
import type { NoteState } from "./noteState.ts";
import { NoteWriting } from "./noteWriting.ts";

/**
 * Makes a note editable in an element, and saves it while it is edited. `onSelect` has to stay the
 * same function.
 */
export function useNoteWriting(
  rootRef: RefObject<HTMLElement | null>,
  document: NoteDocument,
  onSelect: (state: NoteState | undefined) => void,
) {
  const writingRef = useRef<NoteWriting | null>(null);
  const [title, setTitle] = useState(document.title);
  const [problem, setProblem] = useState<SaveProblem>();
  const latestDocument = useRef(document);
  useLayoutEffect(() => {
    latestDocument.current = document;
    writingRef.current?.receive(document);
  }, [document]);
  useLayoutEffect(() => {
    if (rootRef.current === null) return undefined;
    const writing = new NoteWriting(rootRef.current, latestDocument.current, {
      onTitleChange: setTitle,
      onProblem: setProblem,
      onSelect,
    });
    writingRef.current = writing;
    return () => {
      writingRef.current = null;
      void writing.close();
    };
  }, [rootRef, onSelect]);
  return {
    title,
    problem,
    changeTitle: (next: string) => {
      setTitle(next);
      writingRef.current?.changeTitle(next);
    },
    focusText: () => writingRef.current?.editor.focusStart(),
    writingRef,
    save: async () => (await writingRef.current?.save()) ?? true,
  };
}
