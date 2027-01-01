import { type RefObject, useEffect, useRef, useState } from "react";

import { placeTasks } from "../lib/calendarTasks.ts";
import { findCaretLine, type GripPlace } from "../lib/notes/linePlaces.ts";
import { addLineTime } from "../lib/notes/noteLineTasks.ts";
import type { NoteReminders } from "../lib/notes/noteReminders.ts";
import type { NoteWriting } from "../lib/notes/noteWriting.ts";
import { TaskTimeChoices } from "./TaskTimeChoices.tsx";
import { PopPanel } from "./ui/pop-panel.tsx";

/**
 * Gives the checklist line under the mouse a time, which makes it a reminder. Alt+F10 goes to the
 * button for the line the caret is in, as it goes to the bar above selected words.
 */
export function NoteLineTime(props: {
  readonly line: GripPlace | undefined;
  readonly writingRef: RefObject<NoteWriting | null>;
  readonly reminders: NoteReminders;
}) {
  const { line, writingRef, reminders } = props;
  const [openLine, setOpenLine] = useState<GripPlace>();
  const [caretLine, setCaretLine] = useState<GripPlace>();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const shown = openLine ?? caretLine ?? line;
  useEffect(() => {
    const press = (event: KeyboardEvent) => {
      if (!event.altKey || event.key !== "F10" || getSelection()?.isCollapsed !== true) return;
      const found = findCaretLine(writingRef.current);
      if (found?.canHaveTime !== true) return;
      event.preventDefault();
      setCaretLine(found);
    };
    document.addEventListener("keydown", press);
    return () => document.removeEventListener("keydown", press);
  }, [writingRef]);
  useEffect(() => {
    if (caretLine !== undefined) buttonRef.current?.focus();
  }, [caretLine]);
  if (shown?.canHaveTime !== true) return null;
  return (
    <PopPanel
      label="Time for this line"
      className="w-[292px] p-1.5"
      align="end"
      isOpen={openLine !== undefined}
      returnsFocus={false}
      onOpenChange={(isOpen) => {
        setOpenLine(isOpen ? shown : undefined);
        const isInChoices = document.activeElement?.matches('[role="dialog"] *') === true;
        if (!isOpen && isInChoices) writingRef.current?.editor.focus();
      }}
      trigger={
        <button
          ref={buttonRef}
          type="button"
          onBlur={() => setCaretLine(undefined)}
          onKeyDown={(event) => {
            if (event.key === "Escape") writingRef.current?.editor.focus();
          }}
          aria-keyshortcuts="Alt+F10"
          style={{ top: shown.top }}
          className="airdust-press absolute right-3 z-10 h-6 cursor-pointer rounded-full bg-soft px-2.5 text-[12px] font-semibold text-ink-secondary hover:bg-soft-strong hover:text-ink aria-expanded:bg-soft-strong"
        >
          Add time
        </button>
      }
    >
      <TaskTimeChoices
        clock={reminders.clock}
        revision={reminders.revision}
        taken={placeTasks(reminders.list, reminders.clock)}
        onPick={(dueAt) => {
          setOpenLine(undefined);
          const writing = writingRef.current;
          if (writing === null) return;
          writing.editor.focus();
          addLineTime(writing, { blockId: shown.blockId, dueAt }, reminders);
        }}
      />
    </PopPanel>
  );
}
