import { type RefObject, useState } from "react";

import { placeTasks } from "../lib/calendarTasks.ts";
import { addLineTime } from "../lib/notes/noteLineTasks.ts";
import type { NoteReminders } from "../lib/notes/noteReminders.ts";
import type { NoteWriting } from "../lib/notes/noteWriting.ts";
import type { GripPlace } from "../lib/notes/useLineDragging.ts";
import { TaskTimeChoices } from "./TaskTimeChoices.tsx";
import { PopPanel } from "./ui/pop-panel.tsx";

/** Gives the checklist line under the mouse a time, which makes it a reminder. */
export function NoteLineTime(props: {
  readonly line: GripPlace | undefined;
  readonly writingRef: RefObject<NoteWriting | null>;
  readonly reminders: NoteReminders;
}) {
  const { line, writingRef, reminders } = props;
  const [openLine, setOpenLine] = useState<GripPlace>();
  const shown = openLine ?? line;
  if (shown?.canHaveTime !== true) return null;
  return (
    <PopPanel
      label="Time for this line"
      className="w-[292px] p-1.5"
      align="end"
      isOpen={openLine !== undefined}
      onOpenChange={(isOpen) => setOpenLine(isOpen ? shown : undefined)}
      trigger={
        <button
          type="button"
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
          if (writing !== null) addLineTime(writing, { blockId: shown.blockId, dueAt }, reminders);
        }}
      />
    </PopPanel>
  );
}
