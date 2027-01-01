import type { KeyboardEvent } from "react";

import type { SaveProblem } from "../lib/notes/noteSaver.ts";
import type { PageRow } from "../lib/notes/pageTree.ts";
import { NotePath } from "./NotePath.tsx";

const PROBLEM_LABELS: Readonly<Record<SaveProblem, string>> = {
  "not-saved": "Not saved yet",
  "too-long": "Too long to save",
};

interface NoteTitleProps {
  readonly title: string;
  readonly problem: SaveProblem | undefined;
  /** The pages this one is inside of. */
  readonly path: ReadonlyArray<PageRow>;
  /** Nothing was written in it yet, so the writing starts here. */
  readonly isNew: boolean;
  readonly isLocked: boolean;
  readonly onChange: (title: string) => void;
  /** Goes on to the text. */
  readonly onLeave: () => void;
  readonly onOpenNote: (noteId: string) => void;
}

/** The name of a page to write in, after the pages it is inside of. */
export function NoteTitle(props: NoteTitleProps) {
  const { title, problem, path, isNew, isLocked, onChange, onLeave, onOpenNote } = props;
  const pressKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") event.currentTarget.blur();
    if (event.key !== "Enter" && event.key !== "ArrowDown") return;
    event.preventDefault();
    onLeave();
  };
  return (
    <>
      <NotePath pages={path} onOpenNote={onOpenNote} />
      <input
        value={title}
        aria-label="Note name"
        placeholder="Title"
        autoFocus={isNew}
        readOnly={isLocked}
        spellCheck={false}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={pressKey}
        className="note-title -ml-1.5 max-w-full min-w-[60px] truncate rounded-[7px] px-1.5 py-0.5 text-[16px] leading-[22px] font-[650] tracking-[-0.012em] text-ink outline-none placeholder:text-ink-muted hover:bg-[color-mix(in_oklab,var(--ink)_4%,transparent)] focus:bg-[color-mix(in_oklab,var(--ink)_5%,transparent)]"
      />
      {problem !== undefined && (
        <span role="status" className="shrink-0 text-[12.5px] text-ink-muted">
          {PROBLEM_LABELS[problem]}
        </span>
      )}
    </>
  );
}
