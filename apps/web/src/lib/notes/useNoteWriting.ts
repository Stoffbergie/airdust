import { useLayoutEffect, useRef, useState } from "react";

import type { NoteDocument } from "@airdust/contracts";

import type { SaveProblem } from "./noteSaver.ts";
import { NoteWriting } from "./noteWriting.ts";

/** Makes a note editable in an element, and saves it while it is edited. */
export function useNoteWriting(document: NoteDocument) {
  const rootRef = useRef<HTMLDivElement>(null);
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
    });
    writingRef.current = writing;
    return () => {
      writingRef.current = null;
      void writing.close();
    };
  }, []);
  return {
    rootRef,
    title,
    problem,
    changeTitle: (next: string) => {
      setTitle(next);
      writingRef.current?.changeTitle(next);
    },
    focusText: () => writingRef.current?.focusText(),
    save: async () => (await writingRef.current?.save()) ?? true,
  };
}
